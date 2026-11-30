"""HACMS API entry point.

Run locally:  API_SECRET_KEY=dev uvicorn app.main:app --reload
Interactive documentation is served at /docs.
"""
from __future__ import annotations

from fastapi import FastAPI, Depends, HTTPException, status
from pydantic import BaseModel

from .deps import DEMO_USERS, get_audit
from .rbac import PERMISSIONS
from .routers import appointments
from .security import issue_token

app = FastAPI(
    title="HACMS API",
    version="0.1.0",
    description="Healthcare Appointment and Capacity Management System "
                "— ICT753 Project 03. Synthetic data only.",
)
app.include_router(appointments.router)


class DemoLogin(BaseModel):
    user_id: int


@app.post("/auth/demo-token", tags=["auth"])
def demo_token(body: DemoLogin) -> dict:
    """Issue a token for one of the demonstration accounts (prototype only)."""
    user = DEMO_USERS.get(body.user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown demonstration user")
    return {"access_token": issue_token(user.user_id, user.role.value, user.clinic_id),
            "token_type": "bearer", "role": user.role.value, "clinic_id": user.clinic_id}


@app.get("/health", tags=["meta"])
def health() -> dict:
    return {"status": "ok"}


@app.get("/permissions", tags=["meta"])
def permissions() -> dict:
    """The permission matrix, so the interface can hide what a role cannot do."""
    return {perm: sorted(r.value for r in roles) for perm, roles in PERMISSIONS.items()}


@app.get("/audit", tags=["meta"])
def audit_tail(audit=Depends(get_audit)) -> list[dict]:
    return [
        {"user_id": e.user_id, "action": e.action, "entity": e.entity,
         "entity_id": e.entity_id, "outcome": e.outcome,
         "occurred_at": e.occurred_at.isoformat(), "detail": e.detail}
        for e in audit.events()[-50:]
    ]
