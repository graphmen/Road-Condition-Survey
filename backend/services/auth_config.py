"""Env helpers for Auth API. Mirrors lib/supabaseServer.ts + session secret."""
from __future__ import annotations

import os

SIGN_IN_UNAVAILABLE_ERROR = "Sign-in is unavailable right now. Try again shortly."
DEFAULT_AUTH_SECRET = "zim-roads-dev-secret-change-in-production"


def env(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    return value.strip() if isinstance(value, str) else default


def auth_secret() -> str:
    return env("AUTH_SECRET") or DEFAULT_AUTH_SECRET


def supabase_url() -> str:
    return env("SUPABASE_URL").rstrip("/")


def supabase_public_url() -> str:
    return (env("SUPABASE_PUBLIC_URL") or env("SUPABASE_URL")).rstrip("/")


def supabase_anon_key() -> str:
    return env("SUPABASE_ANON_KEY") or env("ANON_KEY")


def supabase_service_key() -> str:
    return (
        env("SUPABASE_SERVICE_ROLE_KEY")
        or env("SUPABASE_SERVICE_KEY")
        or env("SERVICE_ROLE_KEY")
    )


def supabase_jwt_secret() -> str:
    return env("SUPABASE_JWT_SECRET") or env("JWT_SECRET") or env("PGRST_JWT_SECRET")


def database_configured() -> bool:
    return bool(supabase_url() and supabase_service_key())


def collector_db_token_configured() -> bool:
    return bool(supabase_jwt_secret())
