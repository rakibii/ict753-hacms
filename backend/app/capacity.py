"""The utilisation denominator: available minutes per provider per past day.

Each day is computed once, after it has passed, from the roster pattern, the clinic's open
days, breaks, the walk-in hold and leave, and then frozen in provider_capacity_day. The
freeze runs before any change to a roster or to clinic hours, so such a change applies from
today and never rewrites past utilisation.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import Connection, text

from . import clock
from .db import row, scalar
from .reference import Ref, leave_between
from .scheduling import rostered_minutes

_LOCK_KEY = 7531001  # pg_advisory_xact_lock key: one freeze at a time


def day_rows(ref: Ref, key: str, leaves: dict[int, list]) -> list[dict]:
    out = []
    for provider in ref.providers.values():
        minutes = rostered_minutes(ref, provider, key, leaves.get(provider.id, []))
        if minutes > 0:
            out.append({"provider_id": provider.id, "day": date.fromisoformat(key),
                        "clinic_id": provider.clinic_id, "available_minutes": minutes})
    return out


def freeze_until(conn: Connection, ref: Ref, until: str) -> int:
    """Record every day before `until` (exclusive) that is not recorded yet."""
    conn.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _LOCK_KEY})
    last = scalar(conn, "SELECT max(day) FROM provider_capacity_day")
    if last is not None:
        start = clock.add_days(last.isoformat(), 1)
    else:
        # A database without history starts counting from the first day this runs.
        found = row(conn, "SELECT value FROM app_meta WHERE key = 'capacity_from'")
        if found is None:
            conn.execute(text("INSERT INTO app_meta (key, value) VALUES ('capacity_from', to_jsonb(CAST(:day AS text))) "
                              "ON CONFLICT (key) DO NOTHING"), {"day": until})
            return 0
        start = found["value"]
    if start >= until:
        return 0
    days = clock.day_range(start, until)
    tz = next(iter(ref.clinics.values())).tz if ref.clinics else clock.zone("UTC")
    leaves = leave_between(conn, list(ref.providers), clock.local_midnight(days[0], tz),
                           clock.local_midnight(until, tz) + clock.DAY)
    batch = [r for key in days for r in day_rows(ref, key, leaves)]
    if batch:
        conn.execute(text("""
            INSERT INTO provider_capacity_day (provider_id, day, clinic_id, available_minutes)
            VALUES (:provider_id, :day, :clinic_id, :available_minutes)
            ON CONFLICT (provider_id, day) DO NOTHING"""), batch)
    return len(batch)
