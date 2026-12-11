"""Inventory counts for System overview — mirrors lib/system/inventory.ts."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

from backend.services.app_db import app_db, app_db_read

CATEGORY_TO_TABLE = {
    "sealed": "survey_sealed_roads",
    "gravel": "survey_gravel_roads",
    "earth": "survey_earth_roads",
    "bridge": "survey_bridges",
    "footbridge": "survey_footbridges",
    "rail_crossing": "survey_rail_crossings",
    "tollgate": "survey_tollgates",
    "layby": "survey_laybys",
    "busstop": "survey_busstops",
    "junction": "survey_junctions",
    "road_rupture": "survey_road_ruptures",
    "sign": "survey_road_signs",
    "shelvet": "survey_shelvets",
    "culvert": "survey_culverts",
    "piped_causeway": "survey_piped_causeways",
    "drift": "survey_drifts",
    "grid": "survey_grids",
    "catchpit": "survey_catchpits",
    "traffic_calming": "survey_traffic_calming",
    "traffic_lights": "survey_traffic_lights",
    "streetlight": "survey_streetlights",
}

AUDIT_COLUMNS = "id,created_at,user_id,user_email,user_role,action,target_id,target_table,details,ip"


async def count_exact(table_and_query: str) -> int:
    try:
        response = await app_db(
            table_and_query,
            headers={"Prefer": "count=exact", "Range": "0-0"},
        )
        range_header = response.headers.get("content-range") or response.headers.get("Content-Range") or ""
        if "/" in range_header:
            total = range_header.rsplit("/", 1)[-1]
            if total != "*":
                try:
                    return int(total)
                except ValueError:
                    pass
        if response.status_code >= 400:
            return 0
        rows = response.json()
        return len(rows) if isinstance(rows, list) else 0
    except Exception:  # noqa: BLE001
        return 0


async def fetch_category_counts() -> dict[str, int]:
    import asyncio

    async def one(category: str, table: str) -> tuple[str, int]:
        return category, await count_exact(f"{table}?select=survey_id")

    pairs = await asyncio.gather(
        *[one(category, table) for category, table in CATEGORY_TO_TABLE.items()]
    )
    return dict(pairs)


async def list_audit_logs() -> list[dict[str, Any]]:
    rows = await app_db_read(
        f"app_audit_logs?select={AUDIT_COLUMNS}&order=created_at.desc&limit=500"
    )
    return rows if isinstance(rows, list) else []


async def build_system_overview() -> dict[str, Any]:
    import asyncio

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    (
        users_active,
        users_total,
        users_by_role_rows,
        pending_deletions,
        locked_logins,
        categories,
        audit,
    ) = await asyncio.gather(
        count_exact("app_users?select=id&is_active=eq.true"),
        count_exact("app_users?select=id"),
        _safe_roles(),
        count_exact("app_deletion_requests?select=id&status=eq.pending"),
        count_exact(
            f"app_login_attempts?select=attempt_key&locked_until=gt.{quote(now_iso)}"
        ),
        fetch_category_counts(),
        _safe_audit(),
    )

    by_role: dict[str, int] = {}
    for row in users_by_role_rows:
        role = str(row.get("role") or "unknown")
        by_role[role] = by_role.get(role, 0) + 1

    surveys_total = sum(categories.values())
    recent_audit = [
        {
            "id": str(row.get("id") or ""),
            "created_at": str(row.get("created_at") or ""),
            "action": str(row.get("action") or ""),
            "user_email": str(row["user_email"]) if row.get("user_email") else None,
            "user_role": str(row["user_role"]) if row.get("user_role") else None,
        }
        for row in audit[:10]
    ]

    return {
        "users": {"total": users_total, "active": users_active, "by_role": by_role},
        "surveys": {"total": surveys_total, "by_category": categories},
        "deletions": {"pending": pending_deletions},
        "auth": {"locked_logins": locked_logins},
        "recent_audit": recent_audit,
    }


async def _safe_roles() -> list[dict[str, Any]]:
    try:
        rows = await app_db_read("app_users?select=role,is_active")
        return rows if isinstance(rows, list) else []
    except Exception:  # noqa: BLE001
        return []


async def _safe_audit() -> list[dict[str, Any]]:
    try:
        return await list_audit_logs()
    except Exception:  # noqa: BLE001
        return []
