"""KPI definitions. Each is defined once, here and in database/migrations/005_kpi_views.sql,
so every screen works on the same basis (FR-9):

    eligible           attended + no-show + late-cancelled
    no-show rate       no-shows / eligible

A period always ends yesterday, so today's open appointments never count.

The 70% milestone build uses the no-show rate on the operational dashboard. The remaining
measures (utilisation, cancellation rate, lead time, delay, unused capacity) are defined in the
SQL views and come with the management analytics screens, which are not in this build.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import Connection

from . import cache, clock
from .db import rows

PERIOD_DAYS = 365

# Cancellations made with notice are left out of the denominator.
ELIGIBLE = ("attended", "no_show", "late_cancelled")


def period_range(today: str) -> tuple[str, str]:
    """The last 12 months: from (inclusive) and to (exclusive)."""
    return clock.add_days(today, -PERIOD_DAYS), today


def no_show_rate(counts: dict[str, int]) -> float:
    """No-shows as a share of eligible appointments, from a count per status."""
    eligible = sum(counts.get(status, 0) for status in ELIGIBLE)
    return counts.get("no_show", 0) / eligible if eligible else 0.0


def clinic_no_show_rate(conn: Connection, clinic_id: int, today: str) -> float:
    """The clinic's no-show rate over the last 12 months, for the operational dashboard."""
    def compute() -> float:
        start, end = period_range(today)
        found: list[dict[str, Any]] = rows(conn, """
            SELECT status::text AS status, count(*) AS n
            FROM v_appointment_outcome
            WHERE clinic_id = :c AND day >= :start AND day < :end
            GROUP BY status""", c=clinic_id, start=start, end=end)
        return no_show_rate({r["status"]: r["n"] for r in found})
    return cache.cached(("ns12", clinic_id, today), compute)
