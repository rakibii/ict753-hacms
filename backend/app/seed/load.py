"""Writes the synthetic dataset to PostgreSQL, replacing whatever data is there.

Rows go in with COPY, so the full 12-month dataset (about 40,000 appointments and 140,000
history entries) loads in a few seconds.
"""
from __future__ import annotations

import json
import time
from datetime import datetime
from typing import Any, Iterable

from sqlalchemy import Connection, text

from .. import cache, clock
from ..security import hash_password
from . import data
from .generate import Dataset, build

# Every table with data, children first. TRUNCATE does not fire the append-only triggers.
TABLES = [
    "app_meta", "user_session", "audit_event", "scenario_run", "booking_request", "follow_up", "reminder",
    "attendance_event", "appointment", "patient_ref", "provider_capacity_day", "provider_leave", "roster_pattern",
    "provider_service", "service_duration", "service", "app_user", "provider", "clinic", "policy_setting",
]

SEQUENCES = [
    ("clinic", "clinic_id"), ("service", "service_id"), ("provider", "provider_id"), ("patient_ref", "patient_ref_id"),
    ("app_user", "user_id"), ("appointment", "appointment_id"), ("scenario_run", "scenario_id"),
    ("provider_leave", "leave_id"),
]

def _copy(cur: Any, table: str, columns: list[str], items: Iterable[tuple]) -> int:
    n = 0
    with cur.copy(f"COPY {table} ({', '.join(columns)}) FROM STDIN") as copy:
        for item in items:
            copy.write_row(item)
            n += 1
    return n


def reseed(conn: Connection, now: datetime | None = None) -> dict[str, Any]:
    """Replace all data with a fresh synthetic dataset built around `now`."""
    started = time.monotonic()
    now = now or clock.now()
    tz = clock.zone(data.TIMEZONE)
    ds: Dataset = build(now, tz)
    password_hash = hash_password(data.DEMO_PASSWORD)

    conn.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
    counts: dict[str, int] = {}
    raw = conn.connection.driver_connection
    with raw.cursor() as cur:
        counts["clinic"] = _copy(cur, "clinic", [
            "clinic_id", "name", "short_name", "timezone", "opens_at", "closes_at", "open_days", "walk_in_slots",
            "walk_in_start", "walk_in_end"], (
            (c["id"], c["name"], c["short"], data.TIMEZONE, c["opens"], c["closes"], c["open_days"], c["walk_in_slots"],
             c["walk_in_start"], c["walk_in_end"]) for c in data.CLINICS))
        counts["provider"] = _copy(cur, "provider", ["provider_id", "clinic_id", "full_name", "discipline", "active"], (
            (p["id"], p["clinic_id"], p["code"], p["discipline"], True) for p in data.PROVIDERS))
        counts["service"] = _copy(cur, "service", ["service_id", "clinic_id", "name", "short_name", "active"], (
            (s["id"], s["clinic_id"], s["name"], s["short"], True) for s in data.SERVICES))
        _copy(cur, "service_duration", ["service_id", "effective_from", "minutes"], (
            (s["id"], data.DURATIONS_FROM, s["minutes"]) for s in data.SERVICES))
        _copy(cur, "provider_service", ["clinic_id", "provider_id", "service_id"], (
            (s["clinic_id"], pid, s["id"]) for s in data.SERVICES for pid in s["provider_ids"]))
        _copy(cur, "roster_pattern", ["provider_id", "weekday", "starts", "ends", "break_starts", "break_ends"], (
            (pid, d["weekday"], d["start"], d["end"], d.get("break_start"), d.get("break_end"))
            for pid, days in data.ROSTERS.items() for d in days))
        counts["app_user"] = _copy(cur, "app_user", [
            "user_id", "full_name", "email", "password_hash", "role", "clinic_id", "provider_id", "active",
            "must_change_password", "failed_sign_ins", "created_at"], (
            (i + 1, name, email, password_hash, role, clinic, provider, active, False, 0, data.USERS_CREATED_AT)
            for i, (name, email, role, clinic, provider, active) in enumerate(data.USERS)))
        counts["patient_ref"] = _copy(cur, "patient_ref", ["patient_ref_id", "display_code", "created_at"], (
            (i, f"PT-{i:05d}", data.USERS_CREATED_AT) for i in range(1, data.SEEDED_PATIENTS + 1)))
        counts["appointment"] = _copy(cur, "appointment", [
            "appointment_id", "clinic_id", "service_id", "provider_id", "patient_ref_id", "starts_at", "ends_at",
            "booked_at", "status", "booked_by", "arrived_at", "seen_at", "status_at", "status_by", "cancel_reason",
            "note"], ds.appointments)
        counts["attendance_event"] = _copy(cur, "attendance_event", [
            "appointment_id", "old_status", "new_status", "changed_by", "changed_at", "label", "tone", "detail"],
            ds.events)
        counts["reminder"] = _copy(cur, "reminder", [
            "appointment_id", "channel", "queued_at", "simulated_state", "send_at", "attempts", "changed_at"],
            ds.reminders)
        counts["follow_up"] = _copy(cur, "follow_up", [
            "appointment_id", "clinic_id", "reason", "added_at", "closed_at", "close_reason", "closed_by"],
            ds.follow_ups)
        counts["booking_request"] = _copy(cur, "booking_request", ["clinic_id", "requested_on", "outcome"], (
            (c, day, "unserved") for c, day in ds.unserved))
        counts["provider_capacity_day"] = _copy(cur, "provider_capacity_day", [
            "provider_id", "day", "clinic_id", "available_minutes"], ds.capacity)
        counts["audit_event"] = _copy(cur, "audit_event", [
            "user_id", "action", "entity", "entity_id", "outcome", "occurred_at", "detail", "clinic_id"], ds.audit)
        _copy(cur, "policy_setting", ["key", "value"], (
            (key, json.dumps(value)) for key, value in {
                "lateCancelHours": 24, "bookingWindowWeeks": 12, "noShowPromptMinutes": 15, "reminderChannel": "sms",
                "reminderHours": 48, "reminderRetry": "once_1h", "idleSignOutMinutes": 30,
                "lockAfterFailedSignIns": 5}.items()))

    for table, column in SEQUENCES:
        conn.execute(text(f"SELECT setval(pg_get_serial_sequence('{table}', '{column}'), "
                          f"GREATEST((SELECT COALESCE(MAX({column}), 0) FROM {table}), 1))"))
    meta = {"seededFor": ds.anchor, "seededAt": clock.iso(now), "raceNextBooking": False,
            "seed": "20261026", "generator": data.GENERATOR}
    for key, value in meta.items():
        conn.execute(text("INSERT INTO app_meta (key, value) VALUES (:key, CAST(:value AS jsonb))"),
                     {"key": key, "value": json.dumps(value)})
    conn.execute(text("ANALYZE"))  # fresh planner statistics after a bulk load
    cache.bump()
    counts["seconds"] = round(time.monotonic() - started, 1)
    return counts
