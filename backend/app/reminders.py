"""Simulated reminders (FR-7). Nothing here is ever delivered to a real person.

A reminder is queued for the policy's number of hours before the appointment, recorded as
skipped when the booking is closer than that, and withdrawn when the appointment is
cancelled. A simulated dispatcher marks due reminders sent or failed, and retries failures
as the policy allows.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import Connection, text

from . import clock, policy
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


# A fixed share of simulated sends fail, so the queue and the retry rule have something to show.
FAILURE_PERCENT = 3


def process_due(conn: Connection, now: datetime) -> int:
    """Simulate the send of every due reminder, and retry failures the policy allows.

    The simulated dispatcher is taken to have run on time: a reminder counts as sent (or
    failed) at its send time, even when this runs later, for example after a restart.
    """
    retries = policy.RETRIES.get(policy.load(conn)["reminderRetry"], 0)
    changed = conn.execute(text("""
        UPDATE reminder r
        SET simulated_state = CASE WHEN (r.reminder_id * 7919 + r.attempts * 104729) % 100 < :fail
                                   THEN 'failed' ELSE 'sent' END,
            attempts = r.attempts + 1,
            changed_at = r.send_at
        FROM appointment a
        WHERE a.appointment_id = r.appointment_id
          AND r.simulated_state = 'queued' AND r.send_at <= :now
          AND a.status IN ('booked', 'arrived')"""), {"now": now, "fail": FAILURE_PERCENT}).rowcount
    # Retry: a failure is attempted again an hour later, up to the policy's number of retries.
    changed += conn.execute(text("""
        UPDATE reminder r
        SET simulated_state = CASE WHEN (r.reminder_id * 7919 + r.attempts * 104729) % 100 < :fail
                                   THEN 'failed' ELSE 'sent' END,
            attempts = r.attempts + 1,
            changed_at = r.changed_at + interval '1 hour'
        FROM appointment a
        WHERE a.appointment_id = r.appointment_id
          AND r.simulated_state = 'failed' AND r.attempts <= :retries
          AND r.changed_at + interval '1 hour' <= :now
          AND a.starts_at > r.changed_at + interval '1 hour'
          AND a.status IN ('booked', 'arrived')"""), {"now": now, "fail": FAILURE_PERCENT, "retries": retries}).rowcount
    return changed
