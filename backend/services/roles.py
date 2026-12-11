"""Role helpers — mirrors components/helpers.ts for password reset checks."""
from __future__ import annotations

from typing import Any


def is_super_admin(user: dict[str, Any] | None) -> bool:
    return bool(user and user.get("role") == "master_admin" and user.get("is_super_admin"))


def can_provision_role(caller: dict[str, Any], target_role: str) -> bool:
    if not caller or not caller.get("is_active"):
        return False
    if is_super_admin(caller):
        return True
    role = caller.get("role")
    if role == "master_admin":
        return target_role != "master_admin"
    if role == "ict_admin":
        return target_role in {
            "national_coordinator",
            "provincial_coordinator",
            "district_coordinator",
            "data_collector",
        }
    if role == "national_coordinator" and target_role == "provincial_coordinator":
        return True
    if role == "provincial_coordinator" and target_role == "district_coordinator":
        return True
    if role == "district_coordinator" and target_role == "data_collector":
        return True
    return False


def _same_area(a: str | None, b: str | None) -> bool:
    return bool(a and b and a.strip().lower() == b.strip().lower())


def can_administer_user(caller: dict[str, Any] | None, target: dict[str, Any]) -> bool:
    if not caller or not caller.get("is_active") or caller.get("id") == target.get("id"):
        return False
    if target.get("is_super_admin") or target.get("is_training_account"):
        return False
    if is_super_admin(caller):
        return True
    if not can_provision_role(caller, str(target.get("role") or "")):
        return False
    if caller.get("role") == "provincial_coordinator":
        return _same_area(caller.get("province"), target.get("province"))
    if caller.get("role") == "district_coordinator":
        return _same_area(caller.get("district"), target.get("district"))
    return True


def can_reset_user_password(caller: dict[str, Any] | None, target: dict[str, Any]) -> bool:
    return bool(
        caller
        and caller.get("role") in {"master_admin", "ict_admin"}
        and can_administer_user(caller, target)
    )
