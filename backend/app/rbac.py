"""Role-based access control, enforced on the server.

The interface also hides what a role may not do, but that is convenience only: every
request is checked here, so calling the API directly cannot bypass it (NFR-1, acceptance
scenario 6). The web interface's mock API (frontend/src/lib/mock/rbac.ts) mirrors this file.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

RECEPTION = "reception"
CLINIC_MANAGER = "clinic_manager"
PROVIDER = "provider"
ADMINISTRATOR = "administrator"

ROLES = (RECEPTION, CLINIC_MANAGER, PROVIDER, ADMINISTRATOR)
ALL = (RECEPTION, CLINIC_MANAGER, PROVIDER, ADMINISTRATOR)
DESK = (RECEPTION, CLINIC_MANAGER, ADMINISTRATOR)
MANAGE = (CLINIC_MANAGER, ADMINISTRATOR)
ADMIN = (ADMINISTRATOR,)


@dataclass(frozen=True)
class MatrixRow:
    permission: str
    label: str
    roles: tuple[str, ...]


# Shown on the Users and roles screen, in this order.
MATRIX: list[MatrixRow] = [
    MatrixRow("appointment:create", "Create appointment", DESK),
    MatrixRow("appointment:update", "Reschedule or cancel", DESK),
    MatrixRow("attendance:record", "Record attendance", ALL),
    MatrixRow("roster:manage", "Manage rosters", MANAGE),
    MatrixRow("service:manage", "Manage services", MANAGE),
    MatrixRow("analytics:read", "Read analytics", MANAGE),
    MatrixRow("scenario:run", "Run scenarios", MANAGE),
    MatrixRow("user:manage", "Manage users", ADMIN),
    MatrixRow("masterdata:manage", "Clinics and providers", ADMIN),
    MatrixRow("settings:manage", "Policy settings", ADMIN),
    MatrixRow("audit:read", "Read audit log", ADMIN),
]

# Read permissions every screen needs but the matrix does not list.
READS: dict[str, tuple[str, ...]] = {
    "appointment:read": ALL,
    "dashboard:read": DESK,
    "patient:read": DESK,
    "patient:create": DESK,
    "reminder:read": DESK,
    "reminder:manage": DESK,
    "followup:manage": DESK,
    "calendar:read": ALL,
    "session:read": (PROVIDER,),
}

PERMISSIONS: dict[str, tuple[str, ...]] = {**{m.permission: m.roles for m in MATRIX}, **READS}


class Actor(Protocol):
    role: str
    clinic_id: int | None
    provider_id: int | None


def has_permission(role: str, permission: str) -> bool:
    return role in PERMISSIONS.get(permission, ())


def in_scope(actor: Actor, clinic_id: int | None) -> bool:
    """An administrator works across clinics; everyone else is confined to one clinic."""
    if actor.role == ADMINISTRATOR or clinic_id is None:
        return True
    return actor.clinic_id == clinic_id


def may(actor: Actor, permission: str, clinic_id: int | None = None, provider_id: int | None = None) -> bool:
    """The decision taken on every request. A provider may act only on their own appointments."""
    if not has_permission(actor.role, permission):
        return False
    if not in_scope(actor, clinic_id):
        return False
    if actor.role == PROVIDER and provider_id is not None and actor.provider_id != provider_id:
        return False
    return True
