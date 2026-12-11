"""Dependency health probes for System observability — mirrors lib/system/healthChecks.ts."""
from __future__ import annotations

import time
from typing import Any, Awaitable, Callable

import httpx

from backend.services.app_db import app_db
from backend.services.auth_config import (
    database_configured,
    env,
    supabase_anon_key,
    supabase_url,
)

CHECK_TIMEOUT_S = 4.0
ServiceProbe = Callable[[httpx.AsyncClient], Awaitable[httpx.Response]]


def not_configured(service_id: str, label: str) -> dict[str, Any]:
    return {"id": service_id, "label": label, "status": "unknown", "detail": "Not configured"}


async def check_service(service_id: str, label: str, probe: ServiceProbe) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=CHECK_TIMEOUT_S) as client:
            response = await probe(client)
        latency_ms = int((time.perf_counter() - started) * 1000)
        result: dict[str, Any] = {
            "id": service_id,
            "label": label,
            "status": "up" if response.is_success else "down",
            "latency_ms": latency_ms,
        }
        if not response.is_success:
            result["detail"] = f"Health check returned HTTP {response.status_code}"
        return result
    except Exception:  # noqa: BLE001
        return {
            "id": service_id,
            "label": label,
            "status": "down",
            "detail": "Unavailable or timed out",
            "latency_ms": int((time.perf_counter() - started) * 1000),
        }


async def check_gateway() -> dict[str, Any]:
    base = supabase_url()
    if not base:
        return not_configured("supabase-api", "Supabase API gateway")

    async def probe(client: httpx.AsyncClient) -> httpx.Response:
        health = await client.get(f"{base}/health")
        if health.status_code not in {404, 405}:
            return health
        anon = supabase_anon_key()
        if not anon:
            return health
        return await client.get(f"{base}/rest/v1/", headers={"apikey": anon})

    return await check_service("supabase-api", "Supabase API gateway", probe)


async def check_database() -> dict[str, Any]:
    if not database_configured():
        return not_configured("postgres", "Postgres database")

    async def probe(_client: httpx.AsyncClient) -> httpx.Response:
        return await app_db("app_users?select=id&limit=1")

    return await check_service("postgres", "Postgres database", probe)


async def check_geoserver() -> dict[str, Any]:
    public_url = env("NEXT_PUBLIC_GEOSERVER_URL")
    internal_url = env("GEOSERVER_URL")
    in_docker = "supabase-api" in env("SUPABASE_URL") or bool(env("GEOSERVER_URL"))
    fallback = (
        "http://geoserver:8080/geoserver" if in_docker else "http://127.0.0.1:8080/geoserver"
    )
    base = (internal_url or public_url or fallback).rstrip("/")
    capabilities = f"{base}/wms?service=WMS&request=GetCapabilities"

    async def probe(client: httpx.AsyncClient) -> httpx.Response:
        return await client.get(capabilities, headers={"Accept": "application/xml"})

    return await check_service("geoserver", "GeoServer WMS", probe)


async def check_storage() -> dict[str, Any]:
    base = supabase_url()
    if not base:
        return not_configured("storage", "Supabase Storage")

    async def probe(client: httpx.AsyncClient) -> httpx.Response:
        status = await client.get(f"{base}/storage/v1/status")
        if status.status_code not in {404, 405}:
            return status
        return await client.get(
            f"{base}/storage/v1/bucket",
            headers={"apikey": supabase_anon_key()},
        )

    return await check_service("storage", "Supabase Storage", probe)


def overall_from_services(services: list[dict[str, Any]]) -> str:
    if not services:
        return "unknown"
    statuses = [s.get("status") for s in services]
    if all(s == "unknown" for s in statuses):
        return "unknown"
    if any(s == "down" for s in statuses):
        return "problem"
    if any(s in {"degraded", "unknown"} for s in statuses):
        return "warning"
    return "ok"


async def run_all_health_checks() -> dict[str, Any]:
    import asyncio

    services = list(
        await asyncio.gather(
            check_database(),
            check_gateway(),
            check_geoserver(),
            check_storage(),
        )
    )
    # Self probe: API process is up if this handler runs.
    services.append(
        {
            "id": "fastapi",
            "label": "FastAPI Auth API",
            "status": "up",
            "latency_ms": 0,
            "detail": "Self",
        }
    )
    from datetime import datetime, timezone

    return {
        "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "overall": overall_from_services(services),
        "services": services,
    }
