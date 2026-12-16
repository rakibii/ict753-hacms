"""What-if engine for capacity planning (FR-10, acceptance scenario 5).

The baseline is the last 12 months across all clinics. Every result is an ESTIMATE from past
attendance, stored with its assumptions so the comparison can be reproduced. Nothing here
changes a live appointment; overbooking exists only inside this model.

The model, step by step:
 1. Reminder coverage c: no-show rate = rate among reminded * c + rate among unreminded * (1 - c).
    Assumes newly reminded patients behave like those already reminded.
 2. Review length L (baseline 20 min): attended reviews occupy L minutes; the minutes released
    (or consumed) by every booked review become new slots, of which PACKING (80%) form whole
    bookable slots, filled at the baseline booking rate.
 3. Walk-in slots held per clinic day: each slot released becomes 20 bookable minutes, filled
    at the baseline booking rate.
 4. Simulated overbooking: one extra booking per provider day, placed in the two hours with the
    highest no-show rate. It recovers time only when the original patient does not come, and
    adds waiting when both arrive.
 5. Unserved requests (no slot offered within 14 days) fall by the share of new bookings that
    go to them. Mean wait rises as the schedule fills.

The same model runs in the web interface's mock API (frontend/src/lib/mock/scenario.ts).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import Connection

from . import cache, clock
from .fmt import fmt_day_month
from .kpi import collect, period_range
from .util import js_round

MODEL = {
    "baselineReviewMinutes": 20,
    "walkInSlotMinutes": 20,
    "packing": 0.8,
    "unservedShareOfNewBookings": 0.06,
    "unservedShareOfOverbooking": 0.02,
    "overbookingWaitMinutes": 2.2,
    "shorterReviewWaitPerMinute": 0.1,
    "waitElasticity": 1.5,
}


@dataclass
class Baseline:
    metrics: dict[str, float]
    assumptions: dict[str, Any]
    eligible: int
    no_show_reminded: float
    no_show_unreminded: float
    late_cancel_rate: float
    available_minutes: float
    occupied_minutes: float
    mean_attended_minutes: float
    mean_booked_minutes: float
    booking_rate: float
    reviews_booked: int
    reviews_attended: int
    clinic_days: int
    provider_days: int
    peak_hours: list[tuple[int, float]] = field(default_factory=list)
    period_label: str = ""


def baseline_stats(conn: Connection, today: str, walk_in_slots: list[int], clinics: list[int], tz) -> Baseline:
    key = ("baseline", today, tuple(walk_in_slots), tuple(clinics))
    return cache.cached(key, lambda: _baseline(conn, today, walk_in_slots, clinics, tz), ttl=120)


def _baseline(conn: Connection, today: str, walk_in_slots: list[int], clinics: list[int], tz) -> Baseline:
    start, end, _ = period_range(today, "12m")
    data = collect(conn, clinics, "all", start, end)
    records, avail, unserved = data.records, data.avail, data.unserved

    eligible_rows = [r for r in records if r.st != "cancelled"]
    e = len(eligible_rows) or 1
    no_shows = sum(r.st == "no_show" for r in eligible_rows)
    late = sum(r.st == "late_cancelled" for r in eligible_rows)
    reminded = [r for r in eligible_rows if r.rem]
    unreminded = [r for r in eligible_rows if not r.rem]

    def rate(rs) -> float:
        return sum(r.st == "no_show" for r in rs) / len(rs) if rs else 0.0

    attended = [r for r in eligible_rows if r.st == "attended"]
    occupied = sum(r.min for r in attended)
    available = sum(a[3] for a in avail) or 1
    booked_minutes = sum(r.min for r in eligible_rows)
    delays = [r.delay for r in attended if r.delay is not None]

    by_hour: dict[int, list[int]] = {}
    for r in eligible_rows:
        h = by_hour.setdefault(r.hour, [0, 0])
        h[0] += 1
        h[1] += r.st == "no_show"
    peaks = sorted(((hour, ns / n) for hour, (n, ns) in by_hour.items() if n > 200), key=lambda x: -x[1])[:2]

    mean_booked = booked_minutes / e
    utilisation = occupied / available
    coverage = len(reminded) / e
    walk_in = js_round(sum(walk_in_slots) / len(walk_in_slots)) if walk_in_slots else 0

    return Baseline(
        metrics={
            "noShowRate": no_shows / e,
            "utilisation": utilisation,
            "unusedHours": max(0, available - occupied) / 60,
            "unservedRequests": sum(u[2] for u in unserved),
            "meanWaitMinutes": sum(delays) / len(delays) if delays else 0.0,
        },
        assumptions={
            "reminderCoverage": js_round(coverage * 100) / 100,
            "reviewMinutes": MODEL["baselineReviewMinutes"],
            "walkInSlots": walk_in,
            "overbooking": False,
        },
        eligible=e,
        no_show_reminded=rate(reminded),
        no_show_unreminded=rate(unreminded),
        late_cancel_rate=late / e,
        available_minutes=available,
        occupied_minutes=occupied,
        mean_attended_minutes=occupied / len(attended) if attended else mean_booked,
        mean_booked_minutes=mean_booked,
        booking_rate=min(1.0, booked_minutes / available),
        reviews_booked=sum(r.svc == "Review" for r in records),
        reviews_attended=sum(r.svc == "Review" for r in attended),
        clinic_days=len({(a[0], a[2]) for a in avail}),
        provider_days=len(avail),
        peak_hours=peaks,
        period_label=f"12 months to {fmt_day_month(clock.add_days(end, -1), tz, True)}",
    )


def run_model(b: Baseline, a: dict[str, Any]) -> dict[str, float]:
    base = b.metrics
    # 1. Reminders
    no_show = b.no_show_reminded * a["reminderCoverage"] + b.no_show_unreminded * (1 - a["reminderCoverage"])
    attend_rate = max(0.0, 1 - no_show - b.late_cancel_rate)
    occupied = b.occupied_minutes + b.eligible * (base["noShowRate"] - no_show) * b.mean_attended_minutes
    available = b.available_minutes

    # 2. Review length
    review_delta = MODEL["baselineReviewMinutes"] - a["reviewMinutes"]
    occupied -= b.reviews_attended * review_delta
    review_slots = ((b.reviews_booked * review_delta) / b.mean_booked_minutes) * MODEL["packing"]

    # 3. Walk-in slots
    released = (b.assumptions["walkInSlots"] - a["walkInSlots"]) * b.clinic_days
    available += released * MODEL["walkInSlotMinutes"]
    walk_in_slots = (released * MODEL["walkInSlotMinutes"]) / b.mean_booked_minutes

    new_bookings = (review_slots + walk_in_slots) * b.booking_rate
    occupied += new_bookings * attend_rate * b.mean_booked_minutes

    # 4. Overbooking (simulation only)
    overbooked = 0
    if a["overbooking"] and b.peak_hours:
        peak_rate = sum(r for _, r in b.peak_hours) / len(b.peak_hours)
        overbooked = b.provider_days
        occupied += overbooked * peak_rate * (1 - peak_rate - b.late_cancel_rate) * b.mean_booked_minutes

    occupied = max(0.0, min(occupied, available))
    utilisation = occupied / available
    unserved = max(0.0, base["unservedRequests"] - new_bookings * MODEL["unservedShareOfNewBookings"]
                   - overbooked * MODEL["unservedShareOfOverbooking"])
    wait = (base["meanWaitMinutes"] * pow(utilisation / max(base["utilisation"], 0.01), MODEL["waitElasticity"])
            + (MODEL["overbookingWaitMinutes"] if a["overbooking"] else 0)
            + max(0, review_delta) * MODEL["shorterReviewWaitPerMinute"])

    return {
        "noShowRate": no_show,
        "utilisation": utilisation,
        "unusedHours": (available - occupied) / 60,
        "unservedRequests": js_round(unserved),
        "meanWaitMinutes": wait,
    }
