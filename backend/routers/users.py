"""Users admin API — parity with Next.js /api/users and /api/users/[id]."""
from __future__ import annotations

import re
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from backend.services.app_db import is_app_db_unavailable
from backend.services.audit import append_audit_log
from backend.services.auth_config import SIGN_IN_UNAVAILABLE_ERROR
from backend.services.password import generate_temp_password, hash_password
from backend.services.request_auth import authenticate_request
from backend.services.roles import (
    ROLE_LABELS,
    can_administer_user,
    can_delete_user,
    can_provision_role,
    is_super_admin,
    provisionable_roles,
    scope_users_for_caller,
)
from backend.services.users import (
    UserAlreadyExists,
    create_user,
    delete_user_by_id,
    find_user_by_id,
    list_users,
    strip_secrets,
    update_user_by_id,
)

router = APIRouter(prefix="/api/users", tags=["users"])

EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _json(status: int, payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=payload)


def _auth_failure(error: object) -> JSONResponse | None:
    if is_app_db_unavailable(error):
        return _json(503, {"success": False, "error": SIGN_IN_UNAVAILABLE_ERROR})
    return None


def _read_text(value: Any, label: str, max_len: int) -> str | dict[str, str]:
    if value is None:
        return ""
    if not isinstance(value, str):
        return {"error": f"{label} must be text."}
    text = value.strip()
    if len(text) > max_len:
        return {"error": f"{label} must be {max_len} characters or fewer."}
    return text


class CreateUserBody(BaseModel):
    full_name: str | None = None
    email: str | None = None
    phone_number: str | None = None
    role: str | None = None
    province: str | None = None
    district: str | None = None


@router.get("")
@router.get("/")
async def list_users_route(request: Request):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})
        all_users = await list_users()
        scoped = scope_users_for_caller(all_users, auth["user"])
        return _json(
            200,
            {
                "success": True,
                "count": len(scoped),
                "users": scoped,
                "provisionable_roles": provisionable_roles(auth["user"]),
            },
        )
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise


@router.post("")
@router.post("/")
async def create_user_route(request: Request, body: CreateUserBody):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})

        full_name = body.full_name
        email = body.email
        target_role = body.role
        if not full_name or not email or not target_role:
            return _json(
                400,
                {
                    "success": False,
                    "error": "Missing required fields (full_name, email, role)",
                },
            )

        caller = auth["user"]
        if not can_provision_role(caller, str(target_role)):
            return _json(
                403,
                {
                    "success": False,
                    "error": f"Your role cannot provision accounts with role '{target_role}'.",
                },
            )
        if target_role == "master_admin" and not is_super_admin(caller):
            return _json(
                403,
                {
                    "success": False,
                    "error": "Only the Super Master Admin can create Master Admin accounts.",
                },
            )
        if (
            target_role == "ict_admin"
            and not is_super_admin(caller)
            and caller.get("role") != "master_admin"
        ):
            return _json(
                403,
                {
                    "success": False,
                    "error": "Only Master Admin can register ICT team members.",
                },
            )
        if (
            target_role == "developer"
            and not is_super_admin(caller)
            and caller.get("role") != "master_admin"
        ):
            return _json(
                403,
                {
                    "success": False,
                    "error": "Only Master Admin can register System Developer accounts.",
                },
            )

        email_norm = str(email).strip().lower()
        existing = await list_users()
        if any((u.get("email") or "").lower() == email_norm for u in existing):
            return _json(400, {"success": False, "error": "User with this email already exists"})

        temp = generate_temp_password()
        now = datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")
        new_user: dict[str, Any] = {
            "id": f"usr-{int(time.time() * 1000)}",
            "email": str(email).strip(),
            "full_name": str(full_name).strip(),
            "phone_number": body.phone_number or "",
            "role": target_role,
            "created_by": caller["id"],
            "is_active": True,
            "must_change_password": True,
            "is_super_admin": False,
            "password_hash": hash_password(temp),
            "created_at": now,
        }
        if body.province:
            new_user["province"] = body.province
        if body.district:
            new_user["district"] = body.district

        saved = await create_user(new_user)
        await append_audit_log(
            {
                "user_id": caller.get("id"),
                "user_role": caller.get("role"),
                "action": "USER_CREATED",
                "target_id": saved["id"],
                "target_table": "users",
                "details": {"role": saved.get("role")},
            }
        )
        return _json(
            200,
            {
                "success": True,
                "message": "Account created successfully",
                "user": strip_secrets(saved),
                "temporary_password": temp,
            },
        )
    except UserAlreadyExists:
        return _json(400, {"success": False, "error": "User with this email already exists"})
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        return _json(500, {"success": False, "error": str(exc) or "Failed to create user"})


@router.get("/{user_id}")
async def get_user(request: Request, user_id: str):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})
        target = await find_user_by_id(user_id)
        if not target:
            return _json(404, {"success": False, "error": "User not found"})
        if auth["user"]["id"] != target["id"] and not can_administer_user(auth["user"], target):
            return _json(
                403,
                {"success": False, "error": "This account is outside your management scope."},
            )
        return _json(200, {"success": True, "user": strip_secrets(target)})
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise


@router.patch("/{user_id}")
async def patch_user(request: Request, user_id: str):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})
        caller = auth["user"]
        target = await find_user_by_id(user_id)
        if not target:
            return _json(404, {"success": False, "error": "User not found"})
        if not can_administer_user(caller, target):
            return _json(403, {"success": False, "error": "You cannot manage this account."})

        try:
            raw = await request.json()
        except Exception:  # noqa: BLE001
            return _json(400, {"success": False, "error": "Request body must be JSON."})
        if not isinstance(raw, dict):
            return _json(400, {"success": False, "error": "Request body must be JSON."})

        patch: dict[str, Any] = {}
        revoke_sessions = raw.get("revoke_sessions") is True

        if "full_name" in raw:
            name = _read_text(raw["full_name"], "Full name", 120)
            if isinstance(name, dict):
                return _json(400, {"success": False, "error": name["error"]})
            if len(name) < 2:
                return _json(400, {"success": False, "error": "Full name is required."})
            patch["full_name"] = name

        if "email" in raw:
            email = _read_text(raw["email"], "Email", 160)
            if isinstance(email, dict):
                return _json(400, {"success": False, "error": email["error"]})
            if not EMAIL_PATTERN.match(email):
                return _json(400, {"success": False, "error": "Enter a valid email address."})
            taken = any(
                u["id"] != target["id"] and (u.get("email") or "").lower() == email.lower()
                for u in await list_users()
            )
            if taken:
                return _json(
                    400, {"success": False, "error": "Another account already uses this email."}
                )
            if email.lower() != (target.get("email") or "").lower():
                revoke_sessions = True
            patch["email"] = email

        if "phone_number" in raw:
            phone = _read_text(raw["phone_number"], "Phone", 30)
            if isinstance(phone, dict):
                return _json(400, {"success": False, "error": phone["error"]})
            patch["phone_number"] = phone

        if "role" in raw:
            role = raw["role"]
            if not isinstance(role, str) or role not in ROLE_LABELS:
                return _json(400, {"success": False, "error": "Unknown role."})
            if role != target.get("role"):
                if not can_provision_role(caller, role) or (
                    role == "master_admin" and not is_super_admin(caller)
                ):
                    return _json(
                        403,
                        {
                            "success": False,
                            "error": f"Your role cannot assign '{ROLE_LABELS[role]}'.",
                        },
                    )
                patch["role"] = role
                revoke_sessions = True

        for field, label in (("province", "Province"), ("district", "District")):
            if field not in raw:
                continue
            area = _read_text(raw[field], label, 60)
            if isinstance(area, dict):
                return _json(400, {"success": False, "error": area["error"]})
            # Empty string clears jurisdiction (send null to PostgREST).
            patch[field] = area or None

        next_province = patch["province"] if "province" in patch else target.get("province")
        next_district = patch["district"] if "district" in patch else target.get("district")
        if caller.get("role") == "provincial_coordinator":
            if (next_province or "").lower() != (caller.get("province") or "").lower():
                return _json(
                    403,
                    {"success": False, "error": "Accounts you manage must stay in your province."},
                )
        if caller.get("role") == "district_coordinator":
            if (next_district or "").lower() != (caller.get("district") or "").lower():
                return _json(
                    403,
                    {"success": False, "error": "Accounts you manage must stay in your district."},
                )

        if "is_active" in raw:
            if not isinstance(raw["is_active"], bool):
                return _json(400, {"success": False, "error": "is_active must be true or false."})
            patch["is_active"] = raw["is_active"]
            if not raw["is_active"]:
                revoke_sessions = True

        if "must_change_password" in raw:
            if not isinstance(raw["must_change_password"], bool):
                return _json(
                    400,
                    {"success": False, "error": "must_change_password must be true or false."},
                )
            patch["must_change_password"] = raw["must_change_password"]

        changed = [k for k in patch.keys()]
        if not changed and not revoke_sessions:
            return _json(400, {"success": False, "error": "Nothing to update."})

        now = datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")
        if changed:
            patch["updated_at"] = now
        if revoke_sessions:
            patch["sessions_revoked_at"] = now

        updated = await update_user_by_id(target["id"], patch, allow_null=True)
        if not updated:
            return _json(404, {"success": False, "error": "User not found"})

        if patch.get("is_active") is False:
            action = "USER_BLOCKED"
        elif patch.get("is_active") is True and not target.get("is_active"):
            action = "USER_UNBLOCKED"
        elif not changed:
            action = "USER_SESSIONS_REVOKED"
        else:
            action = "USER_UPDATED"

        await append_audit_log(
            {
                "user_id": caller.get("id"),
                "user_role": caller.get("role"),
                "action": action,
                "target_id": target["id"],
                "target_table": "users",
                "details": {"fields": changed, "sessions_revoked": revoke_sessions},
            }
        )
        return _json(200, {"success": True, "user": strip_secrets(updated)})
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise


@router.delete("/{user_id}")
async def delete_user(request: Request, user_id: str):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})
        caller = auth["user"]
        target = await find_user_by_id(user_id)
        if not target:
            return _json(404, {"success": False, "error": "User not found"})
        if not can_delete_user(caller, target):
            return _json(
                403,
                {
                    "success": False,
                    "error": "Only the Master Admin or ICT team can delete this account. Block it instead.",
                },
            )
        if not await delete_user_by_id(target["id"]):
            return _json(404, {"success": False, "error": "User not found"})
        await append_audit_log(
            {
                "user_id": caller.get("id"),
                "user_role": caller.get("role"),
                "action": "USER_DELETED",
                "target_id": target["id"],
                "target_table": "users",
                "details": {"email": target.get("email"), "role": target.get("role")},
            }
        )
        return _json(200, {"success": True, "message": "Account deleted."})
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise
