"""System observability — developer-only health and inventory."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from backend.services.app_db import is_app_db_unavailable
from backend.services.auth_config import SIGN_IN_UNAVAILABLE_ERROR
from backend.services.request_auth import authenticate_request
from backend.services.roles import can_access_system_observability
from backend.services.system_health import run_all_health_checks
from backend.services.system_overview import build_system_overview

router = APIRouter(prefix="/api/system", tags=["system"])


def _json(status: int, payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=payload)


def _auth_failure(error: object) -> JSONResponse | None:
    if is_app_db_unavailable(error):
        return _json(503, {"success": False, "error": SIGN_IN_UNAVAILABLE_ERROR})
    return None


async def _require_developer(request: Request) -> dict[str, Any] | JSONResponse:
    try:
        auth = await authenticate_request(request)
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        raise
    if not auth:
        return _json(401, {"success": False, "error": "Unauthorized"})
    if not can_access_system_observability(auth.get("user")):
        return _json(
            403,
            {
                "success": False,
                "error": "System observability is limited to System Developer accounts.",
            },
        )
    return auth


@router.get("/health")
async def system_health(request: Request):
    auth = await _require_developer(request)
    if isinstance(auth, JSONResponse):
        return auth
    try:
        health = await run_all_health_checks()
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        return _json(500, {"success": False, "error": "Health check failed"})
    return _json(200, {"success": True, **health})


@router.get("/overview")
async def system_overview(request: Request):
    auth = await _require_developer(request)
    if isinstance(auth, JSONResponse):
        return auth
    try:
        overview = await build_system_overview()
    except Exception as exc:  # noqa: BLE001
        down = _auth_failure(exc)
        if down:
            return down
        return _json(500, {"success": False, "error": "Overview failed"})
    checked_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return _json(200, {"success": True, "checked_at": checked_at, **overview})
