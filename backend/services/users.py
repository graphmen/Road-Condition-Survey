"""app_users access — mirrors lib/auth/usersStore.ts (Supabase-backed)."""
from __future__ import annotations

from typing import Any
from urllib.parse import quote

from backend.services.app_db import AppDbUnavailable, app_db, app_db_read

WRITE_FIELDS = (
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
)


class UserAlreadyExists(Exception):
    """Email already taken — mirrors lib/auth/usersStore.UserAlreadyExists."""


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

    # Prefer indexed lookups over listing every account (login hot path).
    by_id = await find_user_by_id(q)
    if by_id:
        return by_id

    # ilike (no wildcards) = case-insensitive equality — matches Next's lowercased compare.
    email_rows = await app_db_read(
        f"app_users?email=ilike.{quote(q, safe='')}&select={USER_COLUMNS}&limit=1"
    )
    if email_rows:
        return from_row(email_rows[0])

    username_rows = await app_db_read(
        f"app_users?username=ilike.{quote(q, safe='')}&select={USER_COLUMNS}&limit=1"
    )
    if username_rows:
        return from_row(username_rows[0])

    # Local-part match (username without domain), same priority as Next usersStore.
    if "@" not in q:
        pattern = quote(f"{q}@*", safe="*")
        candidates = await app_db_read(
            f"app_users?email=ilike.{pattern}&select={USER_COLUMNS}&limit=20"
        )
        matches = [from_row(row) for row in candidates]
        local_hits = [
            user
            for user in matches
            if (user.get("email") or "").lower().split("@")[0] == q
        ]
        if local_hits:
            return local_hits[0]

    return None


def _to_row(user: dict[str, Any]) -> dict[str, Any]:
    row: dict[str, Any] = {}
    for key in WRITE_FIELDS:
        if key not in user:
            continue
        value = user[key]
        if value is None and key == "id":
            continue
        if value is None:
            continue
        row[key] = value
    return row


async def create_user(user: dict[str, Any]) -> dict[str, Any]:
    response = await app_db(
        "app_users",
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=_to_row(user),
    )
    if response.status_code == 409:
        raise UserAlreadyExists()
    if response.status_code >= 400:
        print(f"Create user failed: {response.status_code}")
        raise AppDbUnavailable()
    rows = response.json()
    return from_row(rows[0])


async def update_user_by_id(
    user_id: str, patch: dict[str, Any], *, allow_null: bool = False
) -> dict[str, Any] | None:
    if allow_null:
        body = {k: v for k, v in patch.items() if k != "id"}
    else:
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


async def delete_user_by_id(user_id: str) -> bool:
    response = await app_db(
        f"app_users?id=eq.{quote(user_id, safe='')}",
        method="DELETE",
        headers={"Prefer": "return=representation"},
    )
    if response.status_code >= 400:
        print(f"Delete user failed: {response.status_code}")
        raise AppDbUnavailable()
    rows = response.json()
    return bool(isinstance(rows, list) and len(rows) > 0)
