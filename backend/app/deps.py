"""Shared dependencies: the current user, the store and the audit log."""
from __future__ import annotations

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .audit import AuditLog
from .models import Role, User
from .security import decode_token
from .store import AppointmentStore

_store = AppointmentStore()
_audit = AuditLog()
_bearer = HTTPBearer(auto_error=True)

# Demonstration accounts. Real accounts live in app_user; these exist so the
# prototype can be run and tested without a database.
DEMO_USERS: dict[int, User] = {
    1: User(user_id=1, email="reception.woywoy@example.test",  role=Role.RECEPTION,      clinic_id=1),
    2: User(user_id=2, email="manager.woywoy@example.test",    role=Role.CLINIC_MANAGER, clinic_id=1),
    3: User(user_id=3, email="reception.gosford@example.test", role=Role.RECEPTION,      clinic_id=2),
    4: User(user_id=4, email="provider.woywoy@example.test",   role=Role.PROVIDER,       clinic_id=1, provider_id=1),
    5: User(user_id=5, email="admin@example.test",             role=Role.ADMINISTRATOR),
}


def get_store() -> AppointmentStore:
    return _store


def get_audit() -> AuditLog:
    return _audit


def current_user(credentials: HTTPAuthorizationCredentials = Depends(_bearer)) -> User:
    try:
        payload = decode_token(credentials.credentials)
        user = DEMO_USERS[int(payload["sub"])]
    except Exception as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid token") from exc
    return user
