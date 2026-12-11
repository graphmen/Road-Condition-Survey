"""Login throttle — mirrors lib/auth/loginThrottle.ts."""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone

from backend.services.app_db import AppDbUnavailable, app_db, app_db_read

LOCKED_OUT_ERROR = "Too many failed sign-in attempts. Try again in 15 minutes."


def login_attempt_key(user_id: str | None, username_or_email: str) -> str:
    subject = f"user:{user_id}" if user_id else f"name:{username_or_email.strip().lower()}"
    return hashlib.sha256(subject.encode("utf-8")).hexdigest()


async def is_locked_out(key: str) -> bool:
    rows = await app_db_read(
        f"app_login_attempts?attempt_key=eq.{key}&select=locked_until&limit=1"
    )
    if not rows:
        return False
    locked_until = rows[0].get("locked_until")
    if not locked_until:
        return False
    try:
        when = datetime.fromisoformat(str(locked_until).replace("Z", "+00:00"))
    except ValueError:
        return False
    return when.timestamp() > datetime.now(tz=timezone.utc).timestamp()


async def record_login_failure(key: str) -> bool:
    response = await app_db(
        "rpc/record_login_failure",
        method="POST",
        headers={"Content-Type": "application/json"},
        json={"p_key": key},
    )
    if response.status_code >= 400:
        print(f"Login attempt write failed: {response.status_code}")
        raise AppDbUnavailable()
    return response.json() is not None


async def clear_login_failures(key: str) -> None:
    response = await app_db(
        f"app_login_attempts?attempt_key=eq.{key}",
        method="DELETE",
        headers={"Prefer": "return=minimal"},
    )
    if response.status_code >= 400:
        print(f"Login attempt reset failed: {response.status_code}")
