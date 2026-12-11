"""Env helpers for Auth API. Mirrors lib/supabaseServer.ts + session secret."""
from __future__ import annotations

import os

SIGN_IN_UNAVAILABLE_ERROR = "Sign-in is unavailable right now. Try again shortly."
DEFAULT_AUTH_SECRET = "zim-roads-dev-secret-change-in-production"

# Browser origins that may call Auth API directly (dashboard + local dual-run).
# motid-data / motid-maps are gateways, not SPA origins.
DEFAULT_CORS_ORIGINS = (
    "http://127.0.0.1:3101,"
    "http://localhost:3101,"
    "https://motid.zingsa.dev"
)


def env(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    return value.strip() if isinstance(value, str) else default


def is_production() -> bool:
    return env("APP_ENV").lower() == "production" or env("NODE_ENV").lower() == "production"


def auth_secret() -> str:
    secret = env("AUTH_SECRET")
    if secret:
        return secret
    if is_production():
        raise RuntimeError("AUTH_SECRET is required when APP_ENV=production (or NODE_ENV=production)")
    return DEFAULT_AUTH_SECRET


def master_recovery_key() -> str | None:
    """Emergency super-admin recovery key. No hardcoded default."""
    key = env("MASTER_RECOVERY_KEY")
    return key or None


def cors_allow_all() -> bool:
    return env("CORS_ALLOW_ALL").lower() in {"1", "true", "yes"}


def cors_origins() -> list[str]:
    """Comma-separated allowlist from CORS_ORIGINS or CORS_ALLOWED_ORIGINS."""
    if cors_allow_all():
        return ["*"]
    raw = env("CORS_ORIGINS") or env("CORS_ALLOWED_ORIGINS") or DEFAULT_CORS_ORIGINS
    return [part.strip() for part in raw.split(",") if part.strip()]


def supabase_url() -> str:
    return env("SUPABASE_URL").rstrip("/")


def supabase_public_url() -> str:
    """Host-facing Supabase gateway for phones (never the internal docker DNS name)."""
    explicit = env("SUPABASE_PUBLIC_URL")
    api_port = env("SUPABASE_API_PORT")
    # .env.docker often has http://localhost:8000 while the host maps another port.
    if explicit and "supabase-api" not in explicit:
        if api_port and (
            explicit.rstrip("/").endswith("://localhost:8000")
            or explicit.rstrip("/").endswith("://127.0.0.1:8000")
        ):
            return f"http://127.0.0.1:{api_port}"
        return explicit.rstrip("/")
    if api_port:
        return f"http://127.0.0.1:{api_port}"
    internal = env("SUPABASE_URL").rstrip("/")
    if internal and "supabase-api" not in internal:
        return internal
    return "http://127.0.0.1:8000"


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
