"""app_deletion_requests access — mirrors app/api/deletions/route.ts helpers."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

from backend.services.app_db import app_db, app_db_read


class DeletionWriteError(Exception):
    """PostgREST write failed — map to 500, not sign-in unavailable."""

    def __init__(self, message: str = "Failed to process request") -> None:
        super().__init__(message)
        self.name = "DeletionWriteError"


class DeletionAlreadyReviewed(Exception):
    """Concurrent review won the race (status is no longer pending)."""

    def __init__(self) -> None:
        super().__init__("Deletion request was already reviewed")
        self.name = "DeletionAlreadyReviewed"


def _text(value: Any) -> str | None:
    if value is None:
        return None
    as_text = str(value)
    return None if as_text == "" else as_text


def from_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "survey_id": str(row.get("survey_id") or ""),
        "table_name": str(row.get("table_name") or ""),
        "asset_category": str(row.get("asset_category") or ""),
        "asset_name": _text(row.get("asset_name")),
        "requested_by": str(row.get("requested_by") or ""),
        "requested_by_name": _text(row.get("requested_by_name")),
        "assigned_approver_role": row.get("assigned_approver_role"),
        "assigned_approver_id": _text(row.get("assigned_approver_id")),
        "province": _text(row.get("province")),
        "district": _text(row.get("district")),
        "reason": _text(row.get("reason")),
        "status": row.get("status"),
        "reviewed_by": _text(row.get("reviewed_by")),
        "reviewed_by_name": _text(row.get("reviewed_by_name")),
        "reviewed_at": _text(row.get("reviewed_at")),
        "review_notes": _text(row.get("review_notes")),
        "created_at": _text(row.get("created_at"))
        or datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z"),
    }


async def list_deletions() -> list[dict[str, Any]]:
    rows = await app_db_read("app_deletion_requests?select=*&order=created_at.desc")
    return [from_row(row) for row in rows]


async def find_deletion(deletion_id: str) -> dict[str, Any] | None:
    rows = await app_db_read(
        f"app_deletion_requests?id=eq.{quote(deletion_id, safe='')}&select=*&limit=1"
    )
    if not rows:
        return None
    return from_row(rows[0])


async def insert_deletion(request: dict[str, Any]) -> dict[str, Any]:
    body = {k: v for k, v in request.items() if v is not None}
    response = await app_db(
        "app_deletion_requests",
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=body,
    )
    if response.status_code >= 400:
        print(f"Deletion request was not saved: {response.status_code}")
        raise DeletionWriteError()
    rows = response.json()
    return from_row(rows[0])


async def update_deletion(
    deletion_id: str,
    patch: dict[str, Any],
    *,
    require_pending: bool = False,
) -> dict[str, Any] | None:
    body = {k: v for k, v in patch.items() if k != "id" and v is not None}
    if not body:
        return await find_deletion(deletion_id)

    query = f"app_deletion_requests?id=eq.{quote(deletion_id, safe='')}"
    if require_pending:
        query += "&status=eq.pending"

    response = await app_db(
        query,
        method="PATCH",
        headers={
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        },
        json=body,
    )
    if response.status_code >= 400:
        print(f"Deletion request was not updated: {response.status_code}")
        raise DeletionWriteError()
    rows = response.json()
    if rows:
        return from_row(rows[0])
    if require_pending:
        existing = await find_deletion(deletion_id)
        if not existing:
            return None
        raise DeletionAlreadyReviewed()
    return None
