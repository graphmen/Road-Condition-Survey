"""HMAC session tokens — compatible with lib/auth/session.ts."""
from __future__ import annotations

import hmac
import time
from hashlib import sha256

from backend.services.auth_config import auth_secret

TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000  # 7 days


def create_session_token(user_id: str) -> str:
    exp = int(time.time() * 1000) + TOKEN_TTL_MS
    payload = f"{user_id}.{exp}"
    sig = hmac.new(auth_secret().encode("utf-8"), payload.encode("utf-8"), sha256).hexdigest()
    return f"{payload}.{sig}"


def read_session_token(token: str | None) -> dict | None:
    if not token or not isinstance(token, str):
        return None
    parts = token.split(".")
    if len(parts) != 3:
        return None
    user_id, exp_str, sig = parts
    try:
        exp = float(exp_str)
    except ValueError:
        return None
    if not user_id or exp < time.time() * 1000:
        return None
    payload = f"{user_id}.{exp_str}"
    expected = hmac.new(auth_secret().encode("utf-8"), payload.encode("utf-8"), sha256).hexdigest()
    try:
        a = bytes.fromhex(sig)
        b = bytes.fromhex(expected)
    except ValueError:
        return None
    if len(a) != len(b) or not hmac.compare_digest(a, b):
        return None
    return {"userId": user_id, "issuedAt": int(exp - TOKEN_TTL_MS)}
