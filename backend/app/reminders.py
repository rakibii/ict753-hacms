"""Simulated reminders (FR-7). Nothing here is ever delivered to a real person.

A reminder is queued for the policy's number of hours before the appointment, recorded as
skipped when the booking is closer than that, and withdrawn when the appointment is
cancelled. The reminder queue screen, the simulated sending and its retries are not in the
70% milestone build.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import Connection, text

from . import clock
from .db import row


def queue(conn: Connection, appointment_id: int, start: datetime, channel: str, reminder_hours: int,
          now: datetime) -> dict[str, Any]:
    """Queue (or re-queue) the appointment's reminder; one reminder per appointment."""
    send_at = start - timedelta(hours=reminder_hours)
    status = "queued" if send_at >= now else "skipped"
    conn.execute(text("""
        INSERT INTO reminder (appointment_id, channel, queued_at, simulated_state, send_at, attempts, changed_at)
        VALUES (:id, :channel, :now, :status, :send_at, 0, NULL)
        ON CONFLICT (appointment_id) DO UPDATE
        SET channel = EXCLUDED.channel, queued_at = EXCLUDED.queued_at, simulated_state = EXCLUDED.simulated_state,
            send_at = EXCLUDED.send_at, attempts = 0, changed_at = NULL"""),
        {"id": appointment_id, "channel": channel, "now": now, "status": status, "send_at": send_at})
    return {"status": status, "sendAt": clock.iso(send_at)}


def current(conn: Connection, appointment_id: int) -> dict[str, Any] | None:
    return row(conn, "SELECT channel, simulated_state AS status, send_at FROM reminder WHERE appointment_id = :id",
               id=appointment_id)


def withdraw(conn: Connection, appointment_id: int, now: datetime) -> None:
    conn.execute(text("""
        UPDATE reminder SET simulated_state = 'withdrawn', changed_at = :now
        WHERE appointment_id = :id AND simulated_state = 'queued'"""), {"id": appointment_id, "now": now})
