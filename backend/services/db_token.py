"""Collector DB JWT — compatible with lib/auth/dbToken.ts."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time

from backend.services.auth_config import collector_db_token_configured, supabase_jwt_secret

TOKEN_SECONDS = 3600


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def mint_collector_db_token(user_id: str, now_seconds: int | None = None) -> dict:
    secret = supabase_jwt_secret()
    if not secret:
        raise RuntimeError("SUPABASE_JWT_SECRET is not configured")

    now = int(time.time()) if now_seconds is None else now_seconds
    exp = now + TOKEN_SECONDS
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url(
        json.dumps(
            {
                "sub": user_id,
                "role": "authenticated",
                "aud": "authenticated",
                "scope": "collector_write",
                "iat": now,
                "exp": exp,
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("utf-8")
    signature = _b64url(hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest())
    from datetime import datetime, timezone

    return {
        "token": f"{header}.{payload}.{signature}",
        "expiresAt": datetime.fromtimestamp(exp, tz=timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def is_configured() -> bool:
    return collector_db_token_configured()
