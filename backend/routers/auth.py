"""Auth API — parity with Next.js /api/auth/* (login, me, db-token, passwords, recover)."""
from __future__ import annotations

import hashlib
import hmac
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from backend.services.app_db import is_app_db_unavailable
from backend.services.audit import append_audit_log
from backend.services.auth_config import (
    SIGN_IN_UNAVAILABLE_ERROR,
    master_recovery_key,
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
from backend.services.request_auth import authenticate_request
from backend.services.roles import can_reset_user_password
from backend.services.session import create_session_token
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


class RecoverBody(BaseModel):
    email: str | None = None
    recovery_key: str | None = None
    new_password: str | None = None


def _json(status: int, payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=payload)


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
        auth = await authenticate_request(request)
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
        auth = await authenticate_request(request)
        if not auth:
            return _json(
                401,
                {
                    "success": False,
                    "error": "Your session ended or the account is blocked. Sign in again to save surveys.",
                },
            )

        if auth["stored"].get("must_change_password"):
            return _json(
                403,
                {
                    "success": False,
                    "error": "You must change your password before accessing survey data.",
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
        auth = await authenticate_request(request)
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
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})

        caller = auth["user"]
        if caller.get("role") not in {"master_admin", "ict_admin", "developer"}:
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


@router.post("/recover")
async def recover(body: RecoverBody):
    try:
        email = body.email
        recovery_key = body.recovery_key
        new_password = body.new_password
        if not email or not recovery_key or not new_password:
            return _json(
                400,
                {
                    "success": False,
                    "error": "Email, recovery key, and new password are required.",
                },
            )

        configured = master_recovery_key()
        if not configured:
            return _json(
                503,
                {"success": False, "error": "Recovery is not configured on this server."},
            )
        # Hash both sides so length mismatch cannot leak key length.
        provided_digest = hmac.new(
            b"recover", str(recovery_key).encode("utf-8"), hashlib.sha256
        ).digest()
        configured_digest = hmac.new(
            b"recover", configured.encode("utf-8"), hashlib.sha256
        ).digest()
        if not hmac.compare_digest(provided_digest, configured_digest):
            return _json(403, {"success": False, "error": "Invalid recovery key."})

        if len(str(new_password)) < 8:
            return _json(
                400,
                {"success": False, "error": "New password must be at least 8 characters."},
            )

        user = await find_user_by_email_or_username(str(email))
        if not user or not user.get("is_super_admin"):
            return _json(
                404,
                {
                    "success": False,
                    "error": "Super Master Admin account not found for this email.",
                },
            )

        now = datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")
        await update_user_by_id(
            user["id"],
            {
                "password_hash": hash_password(str(new_password)),
                "must_change_password": False,
                "sessions_revoked_at": now,
                "updated_at": now,
            },
        )
        await append_audit_log(
            {
                "user_id": user.get("id"),
                "user_role": user.get("role"),
                "action": "USER_PASSWORD_RECOVERED",
                "target_id": user["id"],
                "target_table": "users",
            }
        )
        return _json(
            200,
            {
                "success": True,
                "message": "Super Master Admin password recovered. Sign in with your new password.",
            },
        )
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        msg = str(exc) if isinstance(exc, Exception) else "Recovery failed"
        return _json(500, {"success": False, "error": msg})
