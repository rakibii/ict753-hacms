"""Domain types shared across the API.

HACMS holds fictional patient references only. Nothing here models clinical data.
"""
from __future__ import annotations

from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field


class Role(str, Enum):
    RECEPTION = "reception"
    CLINIC_MANAGER = "clinic_manager"
    PROVIDER = "provider"
    ADMINISTRATOR = "administrator"


class AppointmentStatus(str, Enum):
    BOOKED = "booked"
    ATTENDED = "attended"
    CANCELLED = "cancelled"
    LATE_CANCELLED = "late_cancelled"
    NO_SHOW = "no_show"


class User(BaseModel):
    user_id: int
    email: str
    role: Role
    clinic_id: int | None = None      # None only for an administrator
    provider_id: int | None = None


class BookingRequest(BaseModel):
    clinic_id: int
    service_id: int
    provider_id: int
    patient_ref_id: int
    starts_at: datetime
    ends_at: datetime


class Appointment(BaseModel):
    appointment_id: int
    clinic_id: int
    service_id: int
    provider_id: int
    patient_ref_id: int
    starts_at: datetime
    ends_at: datetime
    booked_at: datetime
    status: AppointmentStatus = AppointmentStatus.BOOKED


class StatusChange(BaseModel):
    new_status: AppointmentStatus
    note: str | None = Field(default=None, max_length=500)
