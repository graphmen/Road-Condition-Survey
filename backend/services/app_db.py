"""PostgREST client for app_* tables — mirrors lib/auth/appDb.ts."""
from __future__ import annotations

from typing import Any

import httpx

from backend.services.auth_config import (
    SIGN_IN_UNAVAILABLE_ERROR,
    database_configured,
    supabase_service_key,
    supabase_url,
)


class AppDbUnavailable(Exception):
    def __init__(self) -> None:
        super().__init__(SIGN_IN_UNAVAILABLE_ERROR)
        self.name = "AppDbUnavailable"


def is_app_db_unavailable(error: object) -> bool:
    return isinstance(error, AppDbUnavailable) or (
        isinstance(error, Exception) and getattr(error, "name", None) == "AppDbUnavailable"
    )


def _headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    key = supabase_service_key()
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
    }
    if extra:
        headers.update(extra)
    return headers


async def app_db(table_and_query: str, method: str = "GET", **kwargs: Any) -> httpx.Response:
    if not database_configured():
        raise AppDbUnavailable()
    url = f"{supabase_url()}/rest/v1/{table_and_query}"
    headers = _headers(kwargs.pop("headers", None))
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            return await client.request(method, url, headers=headers, **kwargs)
    except httpx.HTTPError as exc:
        print(f"Database request failed: {type(exc).__name__}")
        raise AppDbUnavailable() from exc


async def app_db_read(table_and_query: str) -> Any:
    response = await app_db(table_and_query)
    if response.status_code >= 400:
        print(f"Database read failed: {response.status_code}")
        raise AppDbUnavailable()
    return response.json()
