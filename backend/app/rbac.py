"""Role-based access control, enforced on the server.

The interface also hides what a user may not do, but that is convenience only:
every decision is taken here, so calling the API directly cannot bypass it
(non-functional requirement NFR-1, acceptance scenario 6).
"""
from __future__ import annotations

from .models import Role

# permission -> roles allowed to exercise it
PERMISSIONS: dict[str, set[Role]] = {
    "appointment:create": {Role.RECEPTION, Role.CLINIC_MANAGER, Role.ADMINISTRATOR},
    "appointment:read":   {Role.RECEPTION, Role.CLINIC_MANAGER, Role.PROVIDER, Role.ADMINISTRATOR},
    "appointment:update": {Role.RECEPTION, Role.CLINIC_MANAGER, Role.ADMINISTRATOR},
    "attendance:record":  {Role.RECEPTION, Role.PROVIDER, Role.CLINIC_MANAGER, Role.ADMINISTRATOR},
    "roster:manage":      {Role.CLINIC_MANAGER, Role.ADMINISTRATOR},
    "analytics:read":     {Role.CLINIC_MANAGER, Role.ADMINISTRATOR},
    "scenario:run":       {Role.CLINIC_MANAGER, Role.ADMINISTRATOR},
    "user:manage":        {Role.ADMINISTRATOR},
    "audit:read":         {Role.ADMINISTRATOR},
}


def has_permission(role: Role, permission: str) -> bool:
    return role in PERMISSIONS.get(permission, set())


def in_scope(user, clinic_id: int) -> bool:
    """An administrator is global; everyone else is confined to their own clinic."""
    if user.role is Role.ADMINISTRATOR:
        return True
    return user.clinic_id == clinic_id


def may(user, permission: str, clinic_id: int | None = None) -> bool:
    if not has_permission(user.role, permission):
        return False
    if clinic_id is not None and not in_scope(user, clinic_id):
        return False
    return True
