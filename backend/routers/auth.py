"""Auth API — parity with Next.js /api/auth/* (login, me, db-token, passwords)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from backend.services.app_db import is_app_db_unavailable
from backend.services.audit import append_audit_log
from backend.services.auth_config import (
    SIGN_IN_UNAVAILABLE_ERROR,
    supabase_anon_key,
    supabase_public_url,
)
from backend.services import db_token as db_token_service
from backend.services.login_throttle import (
    LOCKED_OUT_ERROR,
    clear_login_failures,
    is_locked_out,
    login_attempt_key,
    record_login_failure,
)
from backend.services.password import (
    generate_temp_password,
    hash_password,
    unknown_user_hash,
    verify_password,
)
from backend.services.roles import can_reset_user_password
from backend.services.session import create_session_token, read_session_token
from backend.services.users import (
    find_user_by_email_or_username,
    find_user_by_id,
    strip_secrets,
    update_user_by_id,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

WRONG_LOGIN_ERROR = (
    "Wrong email/username or password. Use Forgot Password or contact Master Admin (ICT)."
)

_dummy_hash: str | None = None


def _unknown_user_hash() -> str:
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = unknown_user_hash()
    return _dummy_hash


class LoginBody(BaseModel):
    usernameOrEmail: str | None = None
    password: str | None = None


class ChangePasswordBody(BaseModel):
    current_password: str | None = None
    new_password: str | None = None


class ResetPasswordBody(BaseModel):
    user_id: str | None = None
    new_password: str | None = None


def _json(status: int, payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=payload)


def _bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization") or request.headers.get("Authorization")
    if not auth:
        return None
    parts = auth.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


async def _authenticate(request: Request) -> dict[str, Any] | None:
    session = read_session_token(_bearer(request))
    if not session:
        return None
    stored = await find_user_by_id(session["userId"])
    if not stored or not stored.get("is_active"):
        return None
    revoked_raw = stored.get("sessions_revoked_at")
    if revoked_raw:
        try:
            revoked_at = datetime.fromisoformat(str(revoked_raw).replace("Z", "+00:00"))
            if session["issuedAt"] < revoked_at.timestamp() * 1000:
                return None
        except ValueError:
            pass
    return {"user": strip_secrets(stored), "stored": stored}


def _auth_failure(error: object) -> JSONResponse | None:
    if is_app_db_unavailable(error):
        return _json(503, {"success": False, "error": SIGN_IN_UNAVAILABLE_ERROR})
    return None


@router.post("/login")
async def login(body: LoginBody):
    try:
        username_or_email = body.usernameOrEmail
        password = body.password

        if (
            not isinstance(username_or_email, str)
            or not isinstance(password, str)
            or not username_or_email.strip()
            or not password
        ):
            return _json(
                400,
                {"success": False, "error": "Please enter both Email/Username and Password"},
            )
        if len(username_or_email) > 200 or len(password) > 200:
            return _json(400, {"success": False, "error": "Email or password is too long"})

        found_user = await find_user_by_email_or_username(username_or_email)
        attempt_key = login_attempt_key(found_user.get("id") if found_user else None, username_or_email)

        if await is_locked_out(attempt_key):
            return _json(429, {"success": False, "error": LOCKED_OUT_ERROR})

        password_ok = verify_password(
            password,
            (found_user or {}).get("password_hash") or _unknown_user_hash(),
        )
        if not found_user or not password_ok:
            if await record_login_failure(attempt_key):
                return _json(429, {"success": False, "error": LOCKED_OUT_ERROR})
            return _json(401, {"success": False, "error": WRONG_LOGIN_ERROR})

        await clear_login_failures(attempt_key)

        if not found_user.get("is_active"):
            return _json(
                403,
                {
                    "success": False,
                    "error": "This account has been deactivated. Contact Master Admin (ICT).",
                },
            )

        updated = await update_user_by_id(
            found_user["id"],
            {"last_login_at": datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")},
        )
        clean_user = strip_secrets(updated or found_user)
        token = create_session_token(clean_user["id"])

        return _json(
            200,
            {
                "success": True,
                "message": "Authentication successful",
                "user": clean_user,
                "token": token,
                "must_change_password": bool(clean_user.get("must_change_password")),
            },
        )
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        print(f"Login failed: {type(exc).__name__}")
        return _json(500, {"success": False, "error": "Authentication error"})


@router.get("/me")
async def me(request: Request):
    try:
        auth = await _authenticate(request)
        if not auth:
            return _json(401, {"success": False, "error": "Session expired. Please sign in again."})
        return _json(200, {"success": True, "user": auth["user"]})
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise


@router.post("/db-token")
async def db_token(request: Request):
    try:
        auth = await _authenticate(request)
        if not auth:
            return _json(
                401,
                {
                    "success": False,
                    "error": "Your session ended or the account is blocked. Sign in again to save surveys.",
                },
            )

        if not db_token_service.is_configured():
            return _json(503, {"success": False, "error": "Survey upload tokens are not configured"})

        minted = db_token_service.mint_collector_db_token(auth["user"]["id"])
        return _json(
            200,
            {
                "success": True,
                "token": minted["token"],
                "expires_at": minted["expiresAt"],
                "supabase_url": supabase_public_url(),
                "anon_key": supabase_anon_key(),
            },
        )
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise


@router.post("/change-password")
async def change_password(request: Request, body: ChangePasswordBody):
    try:
        auth = await _authenticate(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})

        current_password = body.current_password
        new_password = body.new_password
        if not current_password or not new_password:
            return _json(
                400,
                {"success": False, "error": "Current and new password are required."},
            )
        if len(str(new_password)) < 8:
            return _json(
                400,
                {"success": False, "error": "New password must be at least 8 characters."},
            )
        if not verify_password(str(current_password), auth["stored"].get("password_hash")):
            return _json(401, {"success": False, "error": "Current password is incorrect."})

        await update_user_by_id(
            auth["user"]["id"],
            {
                "password_hash": hash_password(str(new_password)),
                "must_change_password": False,
            },
        )
        return _json(200, {"success": True, "message": "Password updated successfully."})
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        msg = str(exc) if isinstance(exc, Exception) else "Failed to change password"
        return _json(500, {"success": False, "error": msg})


@router.post("/reset-password")
async def reset_password(request: Request, body: ResetPasswordBody):
    try:
        auth = await _authenticate(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})

        caller = auth["user"]
        if caller.get("role") not in {"master_admin", "ict_admin"}:
            return _json(
                403,
                {"success": False, "error": "Only Master Admin or ICT team can reset passwords."},
            )

        user_id = body.user_id
        if not user_id:
            return _json(400, {"success": False, "error": "user_id is required"})

        target = await find_user_by_id(str(user_id))
        if not target:
            return _json(404, {"success": False, "error": "User not found"})

        if not can_reset_user_password(caller, target):
            return _json(
                403,
                {"success": False, "error": "You cannot reset the password for this account."},
            )

        temp = str(body.new_password) if body.new_password else generate_temp_password()
        if len(temp) < 8:
            return _json(400, {"success": False, "error": "Password must be at least 8 characters."})

        now = datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")
        await update_user_by_id(
            target["id"],
            {
                "password_hash": hash_password(temp),
                "must_change_password": True,
                "updated_at": now,
                "sessions_revoked_at": now,
            },
        )
        await append_audit_log(
            {
                "user_id": caller.get("id"),
                "user_role": caller.get("role"),
                "action": "USER_PASSWORD_RESET",
                "target_id": target["id"],
                "target_table": "users",
            }
        )
        refreshed = await find_user_by_id(target["id"])
        return _json(
            200,
            {
                "success": True,
                "message": "Password reset successfully.",
                "user": strip_secrets(refreshed or target),
                "temporary_password": temp,
            },
        )
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        msg = str(exc) if isinstance(exc, Exception) else "Reset failed"
        return _json(500, {"success": False, "error": msg})
