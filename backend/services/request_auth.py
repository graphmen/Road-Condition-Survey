"""Authenticate session bearer — shared by auth and users routers."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import Request

from backend.services.session import read_session_token
from backend.services.users import find_user_by_id, strip_secrets


def bearer_token(request: Request) -> str | None:
    auth = request.headers.get("authorization") or request.headers.get("Authorization")
    if not auth:
        return None
    parts = auth.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


async def authenticate_request(request: Request) -> dict[str, Any] | None:
    session = read_session_token(bearer_token(request))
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
