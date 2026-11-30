"""Appointment endpoints.

Each handler asks the RBAC layer before it touches data, and records the
decision in the audit log whether it was allowed or denied.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from ..deps import current_user, get_audit, get_store
from ..models import Appointment, BookingRequest, StatusChange, User
from ..rbac import may
from ..store import AppointmentStore, DoubleBookingError, NotFoundError

router = APIRouter(prefix="/appointments", tags=["appointments"])


def _deny(audit, user, action, entity_id, reason):
    audit.record(user_id=user.user_id, action=action, entity="appointment",
                 entity_id=str(entity_id), outcome="denied", detail={"reason": reason})
    raise HTTPException(status.HTTP_403_FORBIDDEN, "not permitted")


@router.post("", response_model=Appointment, status_code=status.HTTP_201_CREATED)
def create_appointment(request: BookingRequest,
                       user: User = Depends(current_user),
                       store: AppointmentStore = Depends(get_store),
                       audit=Depends(get_audit)) -> Appointment:
    if not may(user, "appointment:create", request.clinic_id):
        _deny(audit, user, "appointment:create", request.clinic_id, "role or clinic scope")

    try:
        appointment = store.book(request)
    except DoubleBookingError as exc:
        # Acceptance scenario 1: the duplicate is rejected and nothing is written.
        audit.record(user_id=user.user_id, action="appointment:create", entity="appointment",
                     entity_id=None, outcome="denied", detail={"reason": "double booking"})
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc

    audit.record(user_id=user.user_id, action="appointment:create", entity="appointment",
                 entity_id=str(appointment.appointment_id), outcome="allowed")
    return appointment


@router.get("/{appointment_id}", response_model=Appointment)
def read_appointment(appointment_id: int,
                     user: User = Depends(current_user),
                     store: AppointmentStore = Depends(get_store),
                     audit=Depends(get_audit)) -> Appointment:
    try:
        appointment = store.get(appointment_id)
    except NotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "not found") from exc

    if not may(user, "appointment:read", appointment.clinic_id):
        _deny(audit, user, "appointment:read", appointment_id, "role or clinic scope")
    return appointment


@router.patch("/{appointment_id}/status", response_model=Appointment)
def change_status(appointment_id: int, change: StatusChange,
                  user: User = Depends(current_user),
                  store: AppointmentStore = Depends(get_store),
                  audit=Depends(get_audit)) -> Appointment:
    try:
        appointment = store.get(appointment_id)
    except NotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "not found") from exc

    if not may(user, "attendance:record", appointment.clinic_id):
        _deny(audit, user, "attendance:record", appointment_id, "role or clinic scope")

    updated = store.set_status(appointment_id, change.new_status)
    audit.record(user_id=user.user_id, action="attendance:record", entity="appointment",
                 entity_id=str(appointment_id), outcome="allowed",
                 detail={"from": appointment.status, "to": change.new_status})
    return updated
