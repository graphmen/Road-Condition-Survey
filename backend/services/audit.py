"""Best-effort audit log writes — mirrors lib/auth/auditLog.ts."""
from __future__ import annotations

import secrets
import time
from typing import Any

from backend.services.app_db import app_db, is_app_db_unavailable


async def append_audit_log(log: dict[str, Any]) -> None:
    entry = {
        "id": log.get("id")
        or f"log-{int(time.time() * 1000)}-{secrets.token_hex(4)}",
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
        "user_id": log.get("user_id"),
        "user_email": log.get("user_email"),
        "user_role": log.get("user_role"),
        "action": log.get("action") or "UNKNOWN",
        "target_id": log.get("target_id"),
        "target_table": log.get("target_table"),
        "details": log.get("details"),
        "ip": log.get("ip"),
    }
    try:
        response = await app_db(
            "app_audit_logs",
            method="POST",
            headers={"Content-Type": "application/json", "Prefer": "return=minimal"},
            json=entry,
        )
        if response.status_code >= 400:
            print(f"Audit log was not saved: {response.status_code}")
    except Exception as exc:  # noqa: BLE001
        print(
            "Audit log was not saved:",
            "unavailable" if is_app_db_unavailable(exc) else "error",
        )
