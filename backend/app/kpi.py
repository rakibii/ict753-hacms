"""KPI definitions. Each is defined once, here and in database/migrations/005_kpi_views.sql,
so every screen compares clinics on the same basis (FR-9, acceptance scenario 4):

    eligible           attended + no-show + late-cancelled
    no-show rate       no-shows / eligible
    cancellation rate  (cancelled + late-cancelled) / all scheduled
    utilisation        attended (occupied) minutes / available minutes
    unused capacity    available minutes - occupied minutes
    median lead time   median whole days from booking to appointment, eligible only
    average delay      mean minutes from scheduled start to seen, where recorded

Available minutes are rostered minutes less breaks, the walk-in hold and leave, frozen per
day in provider_capacity_day. A period always ends yesterday, so today's open appointments
never count.

Clinic, provider, weekday and period filter both sides of utilisation. A service or a booking
lead time describes appointments, not rostered time, so those two filter the occupied minutes
only: utilisation is then the share of the available time that those appointments used.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import Connection

from . import cache, clock
from .db import rows
from .util import median

PERIODS: dict[str, tuple[str, int]] = {
    "12m": ("Last 12 months", 365),
    "6m": ("Last 6 months", 182),
    "3m": ("Last 3 months", 91),
    "1m": ("Last 30 days", 30),
}

WEEKDAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
LEAD_BANDS: list[tuple[str, int, float]] = [
    ("0–2 days", 0, 2),
    ("3–7 days", 3, 7),
    ("8–14 days", 8, 14),
    ("15–28 days", 15, 28),
    ("29+ days", 29, float("inf")),
]
# How a request names a band: ?lead=8-14
LEAD_KEYS = {"0-2": 0, "3-7": 1, "8-14": 2, "15-28": 3, "29-plus": 4}


def period_range(today: str, period: str) -> tuple[str, str, str]:
    """(from inclusive, to exclusive, label)."""
    label, days = PERIODS.get(period, PERIODS["12m"])
    return clock.add_days(today, -days), today, label


@dataclass(slots=True)
class Rec:
    c: int          # clinic
    p: int          # provider
    svc: str        # service name
    day: str        # local day key
    wd: int         # ISO weekday
    hour: int       # local start hour
    lead: int       # whole days from booking to appointment
    st: str         # attended, no_show, late_cancelled or cancelled
    min: int        # scheduled minutes
    rem: bool       # a reminder was sent
    delay: float | None  # minutes from start to seen, attended only


@dataclass
class Data:
    records: list[Rec]
    avail: list[tuple[int, int, str, int]]  # clinic, provider, day, available minutes
    unserved: list[tuple[int, str, int]]    # clinic, day, count


def collect(conn: Connection, clinics: list[int], service: str, start: str, end: str,
            provider_id: int | None = None, weekday: int | None = None, lead: str = "all") -> Data:
    """Outcomes, available minutes and unserved requests for [start, end), filtered."""
    if not clinics:
        return Data([], [], [])
    # starts_at bounds let PostgreSQL use the (clinic_id, starts_at) index; `day` is exact.
    lo = datetime.fromisoformat(start).replace(tzinfo=clock.UTC) - timedelta(days=1)
    hi = datetime.fromisoformat(end).replace(tzinfo=clock.UTC) + timedelta(days=1)
    where = ["day >= :start", "day < :end", "clinic_id = ANY(:clinics)", "starts_at >= :lo", "starts_at < :hi"]
    params: dict[str, Any] = {"start": start, "end": end, "clinics": clinics, "lo": lo, "hi": hi}
    if service != "all":
        where.append("service_name = :service")
        params["service"] = service
    if provider_id is not None:
        where.append("provider_id = :provider")
        params["provider"] = provider_id
    if weekday is not None:
        where.append("weekday = :weekday")
        params["weekday"] = weekday
    if lead != "all":
        _, params["lead_min"], longest = LEAD_BANDS[LEAD_KEYS[lead]]
        where.append("lead_days >= :lead_min")
        if longest != float("inf"):
            where.append("lead_days <= :lead_max")
            params["lead_max"] = longest
    records = [
        Rec(r["clinic_id"], r["provider_id"], r["service_name"], r["day"].isoformat(), r["weekday"], r["hour"],
            r["lead_days"], r["status"], r["scheduled_minutes"], r["reminder_sent"],
            None if r["delay_minutes"] is None else float(r["delay_minutes"]))
        for r in rows(conn, f"""
            SELECT clinic_id, provider_id, service_name, day, weekday, hour, lead_days, status::text AS status,
                   scheduled_minutes, reminder_sent, delay_minutes
            FROM v_appointment_outcome WHERE {' AND '.join(where)}
            ORDER BY starts_at, appointment_id""", **params)
    ]

    cap_where = ["d.day >= :start", "d.day < :end", "d.clinic_id = ANY(:clinics)"]
    if provider_id is not None:
        cap_where.append("d.provider_id = :provider")
    if weekday is not None:
        cap_where.append("EXTRACT(ISODOW FROM d.day) = :weekday")
    if service != "all":
        cap_where.append("""EXISTS (SELECT 1 FROM provider_service ps JOIN service s ON s.service_id = ps.service_id
                                    WHERE ps.provider_id = d.provider_id AND s.name = :service)""")
    avail = [(r["clinic_id"], r["provider_id"], r["day"].isoformat(), r["available_minutes"])
             for r in rows(conn, f"""
                SELECT d.clinic_id, d.provider_id, d.day, d.available_minutes
                FROM provider_capacity_day d WHERE {' AND '.join(cap_where)}""", **params)]

    unserved = [(r["clinic_id"], r["requested_on"].isoformat(), r["n"])
                for r in rows(conn, """
                    SELECT clinic_id, requested_on, count(*) AS n FROM booking_request
                    WHERE outcome = 'unserved' AND requested_on >= :start AND requested_on < :end
                      AND clinic_id = ANY(:clinics)
                    GROUP BY clinic_id, requested_on""", start=start, end=end, clinics=clinics)]
    return Data(records, avail, unserved)


def kpi_values(records: list[Rec], avail: list[tuple[int, int, str, int]]) -> dict[str, float]:
    eligible = scheduled = no_shows = cancels = occupied = delay_n = 0
    delay_sum = 0.0
    leads: list[int] = []
    for r in records:
        scheduled += 1
        if r.st in ("cancelled", "late_cancelled"):
            cancels += 1
        if r.st == "cancelled":
            continue
        eligible += 1
        leads.append(r.lead)
        if r.st == "no_show":
            no_shows += 1
        elif r.st == "attended":
            occupied += r.min
            if r.delay is not None:
                delay_sum += r.delay
                delay_n += 1
    available = sum(a[3] for a in avail)
    return {
        "eligible": eligible,
        "scheduled": scheduled,
        "noShowRate": no_shows / eligible if eligible else 0.0,
        "utilisation": occupied / available if available else 0.0,
        "unusedHours": max(0, available - occupied) / 60,
        "cancellationRate": cancels / scheduled if scheduled else 0.0,
        "medianLeadDays": median(leads),
        "averageDelayMinutes": delay_sum / delay_n if delay_n else 0.0,
    }


def no_show_by_weekday(records: list[Rec]) -> list[dict[str, Any]]:
    out = []
    for wd in range(1, 8):
        day = [r for r in records if r.wd == wd and r.st != "cancelled"]
        if day:
            out.append({"weekday": WEEKDAY_NAMES[wd], "rate": sum(r.st == "no_show" for r in day) / len(day),
                        "eligible": len(day)})
    return out


def no_show_by_month(records: list[Rec], clinics: list[int]) -> list[dict[str, Any]]:
    by: dict[tuple[str, int], list[int]] = {}
    for r in records:
        if r.st == "cancelled":
            continue
        cell = by.setdefault((r.day[:7], r.c), [0, 0])
        cell[0] += 1
        cell[1] += r.st == "no_show"
    months = sorted({r.day[:7] for r in records})
    out = []
    for month in months:
        rates: dict[int, float | None] = {}
        for c in clinics:
            n, ns = by.get((month, c), (0, 0))
            rates[c] = ns / n if n else None
        out.append({"month": month, "label": f"{MONTH_SHORT[int(month[5:7]) - 1]} {month[2:4]}", "rates": rates})
    return out


def no_show_by_lead(records: list[Rec]) -> list[dict[str, Any]]:
    eligible = [r for r in records if r.st != "cancelled"]
    out = []
    for band, lo, hi in LEAD_BANDS:
        band_rows = [r for r in eligible if lo <= r.lead <= hi]
        out.append({
            "band": band,
            "share": len(band_rows) / len(eligible) if eligible else 0.0,
            "rate": sum(r.st == "no_show" for r in band_rows) / len(band_rows) if band_rows else 0.0,
            "eligible": len(band_rows),
        })
    return out


def clinic_no_show_rate(conn: Connection, clinic_id: int, today: str) -> float:
    """The clinic's no-show rate over the last 12 months, for the operational dashboard."""
    def compute() -> float:
        start, end, _ = period_range(today, "12m")
        data = collect(conn, [clinic_id], "all", start, end)
        return kpi_values(data.records, data.avail)["noShowRate"]
    return cache.cached(("ns12", clinic_id, today), compute)


def reminder_coverage(conn: Connection, clinics: list[int], today: str) -> float:
    """Share of eligible appointments in the last 12 months that had a reminder sent."""
    def compute() -> float:
        start, end, _ = period_range(today, "12m")
        data = collect(conn, clinics, "all", start, end)
        eligible = [r for r in data.records if r.st != "cancelled"]
        return sum(r.rem for r in eligible) / len(eligible) if eligible else 0.0
    return cache.cached(("coverage", tuple(sorted(clinics)), today), compute)
