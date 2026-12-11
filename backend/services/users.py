"""app_users access — mirrors lib/auth/usersStore.ts (Supabase-backed)."""
from __future__ import annotations

from typing import Any
from urllib.parse import quote

from backend.services.app_db import AppDbUnavailable, app_db, app_db_read

USER_COLUMNS = ",".join(
    [
        "id",
        "email",
        "username",
        "full_name",
        "phone_number",
        "role",
        "province",
        "district",
        "created_by",
        "is_active",
        "must_change_password",
        "is_super_admin",
        "is_training_account",
        "password_hash",
        "last_login_at",
        "sessions_revoked_at",
        "created_at",
        "updated_at",
    ]
)


def _text(value: Any) -> str | None:
    if value is None:
        return None
    as_text = str(value)
    return None if as_text == "" else as_text


def from_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "email": str(row.get("email") or ""),
        "username": _text(row.get("username")),
        "full_name": str(row.get("full_name") or ""),
        "phone_number": None if row.get("phone_number") is None else str(row["phone_number"]),
        "role": row.get("role"),
        "province": _text(row.get("province")),
        "district": _text(row.get("district")),
        "created_by": _text(row.get("created_by")),
        "is_active": row.get("is_active") is not False,
        "must_change_password": bool(row.get("must_change_password")),
        "is_super_admin": bool(row.get("is_super_admin")),
        "is_training_account": bool(row.get("is_training_account")),
        "password_hash": _text(row.get("password_hash")),
        "last_login_at": _text(row.get("last_login_at")),
        "sessions_revoked_at": _text(row.get("sessions_revoked_at")),
        "created_at": _text(row.get("created_at")),
        "updated_at": _text(row.get("updated_at")),
    }


def strip_secrets(user: dict[str, Any]) -> dict[str, Any]:
    clean = dict(user)
    clean.pop("password_hash", None)
    clean.pop("password", None)
    return clean


async def list_users() -> list[dict[str, Any]]:
    rows = await app_db_read(
        f"app_users?select={USER_COLUMNS}&order=created_at.asc.nullsfirst,id.asc"
    )
    return [from_row(row) for row in rows]


async def find_user_by_id(user_id: str) -> dict[str, Any] | None:
    rows = await app_db_read(
        f"app_users?id=eq.{quote(user_id, safe='')}&select={USER_COLUMNS}&limit=1"
    )
    if not rows:
        return None
    return from_row(rows[0])


async def find_user_by_email_or_username(query: str) -> dict[str, Any] | None:
    q = query.strip().lower()
    if not q:
        return None
    users = await list_users()
    matches = []
    for user in users:
        email = (user.get("email") or "").lower()
        username = (user.get("username") or "").lower()
        local = email.split("@")[0] if email else ""
        if email == q or username == q or local == q or user.get("id") == q:
            matches.append(user)
    return (
        next((u for u in matches if (u.get("email") or "").lower() == q), None)
        or next((u for u in matches if (u.get("username") or "").lower() == q), None)
        or next((u for u in matches if u.get("id") == q), None)
        or (matches[0] if matches else None)
    )


async def update_user_by_id(user_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    body = {k: v for k, v in patch.items() if k != "id" and v is not None}
    if not body:
        return await find_user_by_id(user_id)
    response = await app_db(
        f"app_users?id=eq.{quote(user_id, safe='')}",
        method="PATCH",
        headers={
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=body,
    )
    if response.status_code >= 400:
        print(f"Update user failed: {response.status_code}")
        raise AppDbUnavailable()
    rows = response.json()
    if not rows:
        return None
    return from_row(rows[0])
