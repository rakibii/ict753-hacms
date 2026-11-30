"""In-memory appointment store for the prototype.

The overlap rule is duplicated here deliberately. The database holds the real
guarantee through a GiST exclusion constraint (001_initial_schema.sql); this
copy lets the API fail fast with a clear message instead of surfacing a raw
integrity error, and lets the rules be unit-tested without a database.
"""
from __future__ import annotations

from datetime import datetime, timezone
from itertools import count

from .models import Appointment, AppointmentStatus, BookingRequest


class DoubleBookingError(Exception):
    """Raised when a provider already has an appointment overlapping that time."""


class NotFoundError(Exception):
    pass


OCCUPYING = {AppointmentStatus.BOOKED, AppointmentStatus.ATTENDED}


class AppointmentStore:
    def __init__(self) -> None:
        self._rows: dict[int, Appointment] = {}
        self._history: list[tuple[int, AppointmentStatus | None, AppointmentStatus]] = []
        self._ids = count(1)

    @staticmethod
    def _overlaps(a_start, a_end, b_start, b_end) -> bool:
        return a_start < b_end and b_start < a_end

    def conflicts(self, provider_id: int, starts_at: datetime, ends_at: datetime,
                  ignore_id: int | None = None) -> list[Appointment]:
        return [
            row for row in self._rows.values()
            if row.provider_id == provider_id
            and row.appointment_id != ignore_id
            and row.status in OCCUPYING
            and self._overlaps(starts_at, ends_at, row.starts_at, row.ends_at)
        ]

    def book(self, request: BookingRequest) -> Appointment:
        if request.ends_at <= request.starts_at:
            raise ValueError("ends_at must be after starts_at")
        if self.conflicts(request.provider_id, request.starts_at, request.ends_at):
            raise DoubleBookingError(
                f"provider {request.provider_id} already has an appointment in that period")

        appointment = Appointment(
            appointment_id=next(self._ids),
            booked_at=datetime.now(timezone.utc),
            **request.model_dump(),
        )
        self._rows[appointment.appointment_id] = appointment
        self._history.append((appointment.appointment_id, None, appointment.status))
        return appointment

    def get(self, appointment_id: int) -> Appointment:
        try:
            return self._rows[appointment_id]
        except KeyError as exc:
            raise NotFoundError(appointment_id) from exc

    def set_status(self, appointment_id: int, new_status: AppointmentStatus) -> Appointment:
        current = self.get(appointment_id)
        updated = current.model_copy(update={"status": new_status})
        self._rows[appointment_id] = updated
        # append-only: the previous status is never discarded (NFR-4)
        self._history.append((appointment_id, current.status, new_status))
        return updated

    def history(self, appointment_id: int) -> list[tuple]:
        return [h for h in self._history if h[0] == appointment_id]

    def all(self) -> list[Appointment]:
        return list(self._rows.values())
