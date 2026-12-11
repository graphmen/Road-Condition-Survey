"""Deletion approvals — parity with Next.js /api/deletions."""
from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from backend.services.app_db import is_app_db_unavailable
from backend.services.audit import append_audit_log
from backend.services.auth_config import SIGN_IN_UNAVAILABLE_ERROR
from backend.services.deletions import (
    DeletionAlreadyReviewed,
    DeletionWriteError,
    find_deletion,
    insert_deletion,
    list_deletions,
    update_deletion,
)
from backend.services.request_auth import authenticate_request
from backend.services.roles import (
    can_review_deletion,
    can_view_deletion,
    get_supervisor_role,
)

router = APIRouter(prefix="/api/deletions", tags=["deletions"])


def _json(status: int, payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=payload)


def _auth_failure(error: object) -> JSONResponse | None:
    if is_app_db_unavailable(error):
        return _json(503, {"success": False, "error": SIGN_IN_UNAVAILABLE_ERROR})
    return None


def _failed(error: object) -> JSONResponse:
    if isinstance(error, DeletionAlreadyReviewed):
        return _json(409, {"success": False, "error": "Deletion request was already reviewed"})
    if isinstance(error, DeletionWriteError):
        return _json(500, {"success": False, "error": "Failed to process request"})
    down = _auth_failure(error)
    if down:
        return down
    return _json(500, {"success": False, "error": "Failed to process request"})


class DeletionBody(BaseModel):
    action: str | None = None
    survey_id: str | None = None
    table_name: str | None = None
    asset_category: str | None = None
    asset_name: str | None = None
    reason: str | None = None
    request_id: str | None = None
    decision: str | None = None
    review_notes: str | None = None


@router.get("")
@router.get("/")
async def get_deletions(request: Request):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})

        scoped = [
            row
            for row in await list_deletions()
            if can_view_deletion(auth["user"], row)
        ]
        return _json(200, {"success": True, "count": len(scoped), "requests": scoped})
    except Exception as exc:  # noqa: BLE001
        return _failed(exc)


@router.post("")
@router.post("/")
async def post_deletion(request: Request, body: DeletionBody):
    try:
        auth = await authenticate_request(request)
        if not auth:
            return _json(401, {"success": False, "error": "Authentication required"})
        user = auth["user"]
        action = body.action

        if action == "request_deletion":
            survey_id = body.survey_id
            if not survey_id:
                return _json(400, {"success": False, "error": "Missing survey_id"})

            assigned = get_supervisor_role(str(user.get("role") or ""))
            now = datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")
            new_request = {
                "id": f"del-{int(time.time() * 1000)}",
                "survey_id": survey_id,
                "table_name": body.table_name or "road_surveys",
                "asset_category": body.asset_category or "unknown",
                "asset_name": body.asset_name or survey_id,
                "requested_by": user["id"],
                "requested_by_name": user.get("full_name"),
                "assigned_approver_role": assigned,
                "province": user.get("province"),
                "district": user.get("district"),
                "reason": body.reason or "Field defect error / duplicate entry",
                "status": "pending",
                "created_at": now,
            }
            saved = await insert_deletion(new_request)
            await append_audit_log(
                {
                    "user_id": user.get("id"),
                    "user_role": user.get("role"),
                    "action": "DELETION_REQUESTED",
                    "target_id": survey_id,
                    "target_table": body.table_name,
                    "details": {
                        "reason": body.reason,
                        "assigned_approver_role": assigned,
                    },
                }
            )
            label = assigned.replace("_", " ")
            return _json(
                200,
                {
                    "success": True,
                    "message": f"Deletion request submitted. Escalated to {label} for review.",
                    "request": saved,
                },
            )

        if action == "review_deletion":
            request_id = body.request_id
            decision = body.decision
            if not request_id or decision not in {"approved", "rejected"}:
                return _json(
                    400,
                    {"success": False, "error": "Missing request_id or valid decision"},
                )

            target = await find_deletion(str(request_id))
            if not target:
                return _json(404, {"success": False, "error": "Deletion request not found"})
            if target.get("status") != "pending":
                return _json(
                    409,
                    {"success": False, "error": "Deletion request was already reviewed"},
                )
            if not can_review_deletion(user, target):
                return _json(
                    403,
                    {"success": False, "error": "This deletion request is not assigned to you"},
                )

            now = datetime.now(tz=timezone.utc).isoformat().replace("+00:00", "Z")
            try:
                saved = await update_deletion(
                    target["id"],
                    {
                        "status": decision,
                        "reviewed_by": user["id"],
                        "reviewed_by_name": user.get("full_name"),
                        "reviewed_at": now,
                        "review_notes": body.review_notes or "",
                    },
                    require_pending=True,
                )
            except DeletionAlreadyReviewed:
                return _json(
                    409,
                    {"success": False, "error": "Deletion request was already reviewed"},
                )
            if not saved:
                return _json(404, {"success": False, "error": "Deletion request not found"})

            await append_audit_log(
                {
                    "user_id": user.get("id"),
                    "user_role": user.get("role"),
                    "action": (
                        "DELETION_APPROVED" if decision == "approved" else "DELETION_REJECTED"
                    ),
                    "target_id": target.get("survey_id"),
                    "target_table": target.get("table_name"),
                    "details": {
                        "decision": decision,
                        "review_notes": body.review_notes,
                    },
                }
            )
            return _json(
                200,
                {
                    "success": True,
                    "message": f"Deletion request {decision} successfully.",
                    "request": saved,
                },
            )

        return _json(400, {"success": False, "error": "Invalid action"})
    except Exception as exc:  # noqa: BLE001
        return _failed(exc)
