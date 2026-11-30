"""Role-based access control: acceptance scenario 6 and NFR-1.

These tests call the API directly rather than through the interface, so they
prove the rule is enforced on the server.
"""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.deps import get_audit
from app.main import app
from app.models import Role
from app.rbac import may
from app.models import User

client = TestClient(app)
START = datetime(2027, 4, 1, 9, 0, tzinfo=timezone.utc)


def token_for(user_id: int) -> str:
    response = client.post("/auth/demo-token", json={"user_id": user_id})
    assert response.status_code == 200
    return response.json()["access_token"]


def auth(user_id: int) -> dict:
    return {"Authorization": f"Bearer {token_for(user_id)}"}


def booking(provider_id=10, clinic_id=1, offset=0):
    starts = START + timedelta(minutes=offset)
    return {"clinic_id": clinic_id, "service_id": 1, "provider_id": provider_id,
            "patient_ref_id": 1, "starts_at": starts.isoformat(),
            "ends_at": (starts + timedelta(minutes=30)).isoformat()}


def test_request_without_a_token_is_rejected():
    """No credentials is 401 Unauthorized; a wrong role is 403 Forbidden."""
    assert client.post("/appointments", json=booking()).status_code == 401


def test_reception_can_book_in_its_own_clinic():
    response = client.post("/appointments", json=booking(provider_id=11), headers=auth(1))
    assert response.status_code == 201


def test_reception_cannot_book_in_another_clinic():
    """Scenario 6: a cross-clinic write is denied and the denial is logged."""
    before = len(get_audit().denials())
    response = client.post("/appointments",
                           json=booking(provider_id=12, clinic_id=2), headers=auth(1))
    assert response.status_code == 403
    assert len(get_audit().denials()) == before + 1


def test_provider_cannot_create_an_appointment():
    response = client.post("/appointments", json=booking(provider_id=13), headers=auth(4))
    assert response.status_code == 403


def test_administrator_is_not_restricted_by_clinic():
    response = client.post("/appointments",
                           json=booking(provider_id=14, clinic_id=2), headers=auth(5))
    assert response.status_code == 201


def test_duplicate_booking_returns_conflict():
    first = client.post("/appointments", json=booking(provider_id=15), headers=auth(1))
    assert first.status_code == 201
    second = client.post("/appointments", json=booking(provider_id=15), headers=auth(1))
    assert second.status_code == 409


@pytest.mark.parametrize("role,permission,expected", [
    (Role.RECEPTION,      "analytics:read",     False),
    (Role.RECEPTION,      "appointment:create", True),
    (Role.CLINIC_MANAGER, "analytics:read",     True),
    (Role.CLINIC_MANAGER, "user:manage",        False),
    (Role.PROVIDER,       "attendance:record",  True),
    (Role.PROVIDER,       "roster:manage",      False),
    (Role.ADMINISTRATOR,  "audit:read",         True),
])
def test_permission_matrix(role, permission, expected):
    user = User(user_id=99, email="t@example.test", role=role, clinic_id=1)
    assert may(user, permission) is expected
