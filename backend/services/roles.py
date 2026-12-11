"""Role helpers — mirrors components/helpers.ts + usersStore.provisionableRoles."""
from __future__ import annotations

from typing import Any

ROLE_LABELS = {
    "master_admin": "Master Admin (National ICT)",
    "ict_admin": "ICT Team Member",
    "developer": "System Developer",
    "national_coordinator": "National Coordinator",
    "provincial_coordinator": "Provincial Coordinator",
    "district_coordinator": "District Coordinator",
    "data_collector": "Data Collector (Field Surveyor)",
}


def is_super_admin(user: dict[str, Any] | None) -> bool:
    return bool(user and user.get("role") == "master_admin" and user.get("is_super_admin"))


def can_access_system_observability(user: dict[str, Any] | None) -> bool:
    return bool(user and user.get("is_active") and user.get("role") == "developer")


def has_national_survey_scope(user: dict[str, Any] | None) -> bool:
    if not user:
        return False
    if user.get("is_training_account"):
        return True
    return user.get("role") in {
        "master_admin",
        "ict_admin",
        "developer",
        "national_coordinator",
    }


def can_provision_role(caller: dict[str, Any], target_role: str) -> bool:
    if not caller or not caller.get("is_active"):
        return False
    if is_super_admin(caller):
        return True
    role = caller.get("role")
    if role == "master_admin":
        return target_role != "master_admin"
    if role in {"ict_admin", "developer"}:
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
    if caller.get("role") == "developer":
        return target.get("role") != "master_admin"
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
        and caller.get("role") in {"master_admin", "ict_admin", "developer"}
        and can_administer_user(caller, target)
    )


def can_delete_user(caller: dict[str, Any] | None, target: dict[str, Any]) -> bool:
    return bool(
        caller
        and caller.get("role") in {"master_admin", "ict_admin", "developer"}
        and can_administer_user(caller, target)
    )


def get_supervisor_role(role: str | None) -> str:
    """One step up the approval chain — mirrors helpers.getSupervisorRole."""
    mapping = {
        "data_collector": "district_coordinator",
        "district_coordinator": "provincial_coordinator",
        "provincial_coordinator": "national_coordinator",
        "national_coordinator": "master_admin",
        "ict_admin": "master_admin",
        "developer": "master_admin",
        "master_admin": "master_admin",
    }
    return mapping.get(str(role or ""), "master_admin")


def _same_area_or_open(caller_area: str | None, request_area: str | None) -> bool:
    """Match deletions.route.ts sameArea: missing either side counts as in-scope."""
    if not caller_area or not request_area:
        return True
    return str(caller_area).lower() == str(request_area).lower()


def can_review_deletion(user: dict[str, Any], request: dict[str, Any]) -> bool:
    """Whether a deletion falls under the caller's approval scope (pending or history)."""
    role = user.get("role")
    assigned = request.get("assigned_approver_role")
    if role in {"master_admin", "ict_admin", "developer"}:
        return True
    if role == "national_coordinator":
        return assigned == "national_coordinator"
    if role == "provincial_coordinator":
        return assigned == "provincial_coordinator" and _same_area_or_open(
            user.get("province"), request.get("province")
        )
    if role == "district_coordinator":
        return assigned == "district_coordinator" and _same_area_or_open(
            user.get("district"), request.get("district")
        )
    return False


def can_view_deletion(user: dict[str, Any], request: dict[str, Any]) -> bool:
    """List visibility: own requests, or anything in the caller's review scope."""
    if user.get("id") and request.get("requested_by") == user.get("id"):
        return True
    return can_review_deletion(user, request)


def provisionable_roles(caller: dict[str, Any]) -> list[str]:
    if is_super_admin(caller) or caller.get("role") == "master_admin":
        return [
            "master_admin",
            "ict_admin",
            "developer",
            "national_coordinator",
            "provincial_coordinator",
            "district_coordinator",
            "data_collector",
        ]
    if caller.get("role") in {"ict_admin", "developer"}:
        return [
            "national_coordinator",
            "provincial_coordinator",
            "district_coordinator",
            "data_collector",
        ]
    if caller.get("role") == "national_coordinator":
        return ["provincial_coordinator"]
    if caller.get("role") == "provincial_coordinator":
        return ["district_coordinator"]
    if caller.get("role") == "district_coordinator":
        return ["data_collector"]
    return []


def scope_users_for_caller(
    all_users: list[dict[str, Any]], caller: dict[str, Any]
) -> list[dict[str, Any]]:
    from backend.services.users import strip_secrets

    scoped = [strip_secrets(u) for u in all_users]
    if is_super_admin(caller) or caller.get("role") in {"master_admin", "ict_admin", "developer"}:
        return scoped
    if caller.get("role") == "provincial_coordinator" and caller.get("province"):
        province = str(caller["province"]).lower()
        return [
            u
            for u in scoped
            if not u.get("province") or str(u["province"]).lower() == province
        ]
    if caller.get("role") == "district_coordinator" and caller.get("district"):
        district = str(caller["district"]).lower()
        return [
            u
            for u in scoped
            if not u.get("district") or str(u["district"]).lower() == district
        ]
    if caller.get("role") == "national_coordinator":
        return scoped
    return []
