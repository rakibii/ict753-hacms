"""Scheduling rules: rosters, held time, free time, bookable slots and the no-overlap check.

Pure functions over the reference snapshot and the day's appointments, so they can be
tested without a database. They follow the rules the screens show (screen inventory,
"Business rules the screens assume"), and the mock API in frontend/src/lib/mock/domain.ts
applies the same ones.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from . import clock
from .reference import Booking, Provider, Ref, RosterDay, Service
from .util import js_round

# Statuses that hold a provider's time: the WHERE clause of appointment_no_double_booking.
ACTIVE = ("booked", "arrived", "attended")
# Statuses that use up a slot for capacity counts: a no-show's time is lost too.
FREE_BUSY = ("booked", "arrived", "attended", "no_show")
STANDARD_SLOT = 20

Interval = tuple[int, int]  # minutes of the day, end exclusive


@dataclass
class Window:
    start: int
    end: int
    kind: str  # "break" or "reserved"


def service_minutes(service: Service, key: str) -> int:
    """The service length that applies to bookings on the given day."""
    minutes = service.durations[0][1]
    for start, value in service.durations:
        if start <= key:
            minutes = value
    return minutes


def pending_duration(service: Service, key: str) -> tuple[str, int] | None:
    for start, value in service.durations:
        if start > key:
            return start, value
    return None


def roster_day(ref: Ref, provider: Provider, key: str) -> RosterDay | None:
    """The provider's session for the day, or None when not rostered or the clinic is closed."""
    wd = clock.weekday(key)
    clinic = ref.clinics[provider.clinic_id]
    if wd not in clinic.open_days or not provider.active:
        return None
    return ref.rosters.get(provider.id, {}).get(wd)


def held_windows(ref: Ref, provider: Provider, day: RosterDay) -> list[Window]:
    """The break and the walk-in hold. Advance bookings cannot use them."""
    out: list[Window] = []
    if day.break_start and day.break_end:
        out.append(Window(clock.hm_to_minutes(day.break_start), clock.hm_to_minutes(day.break_end), "break"))
    clinic = ref.clinics[provider.clinic_id]
    if clinic.walk_in_slots > 0:
        out.append(Window(clock.hm_to_minutes(clinic.walk_in_start), clock.hm_to_minutes(clinic.walk_in_end), "reserved"))
    return out


def leave_on(leaves: list[tuple[datetime, datetime]], key: str, tz: ZoneInfo) -> list[Interval]:
    """Leave that touches the day, in minutes of the day."""
    day_start = clock.local_midnight(key, tz)
    day_end = day_start + clock.DAY
    out: list[Interval] = []
    for start, end in leaves:
        if start < day_end and end > day_start:
            out.append((max(0, js_round((start - day_start) / clock.MINUTE)),
                        min(24 * 60, js_round((end - day_start) / clock.MINUTE))))
    return out


def merge_intervals(items: list[Interval]) -> list[Interval]:
    out: list[list[int]] = []
    for start, end in sorted(items, key=lambda iv: iv[0]):
        if out and start <= out[-1][1]:
            out[-1][1] = max(out[-1][1], end)
        else:
            out.append([start, end])
    return [(a, b) for a, b in out]


def rostered_minutes(ref: Ref, provider: Provider, key: str, leaves: list[tuple[datetime, datetime]]) -> int:
    """Available minutes: the session less breaks, the walk-in hold and leave."""
    day = roster_day(ref, provider, key)
    if not day:
        return 0
    s, e = clock.hm_to_minutes(day.start), clock.hm_to_minutes(day.end)
    total = e - s
    # Overlapping holds (a break inside the walk-in hour) count once.
    held = merge_intervals([(max(s, w.start), min(e, w.end)) for w in held_windows(ref, provider, day)
                            if min(e, w.end) > max(s, w.start)])
    for a, b in held:
        total -= b - a
    for a, b in leave_on(leaves, key, ref.clinics[provider.clinic_id].tz):
        total -= max(0, min(e, b) - max(s, a))
    return max(0, total)


def find_overlap(bookings: list[Booking], start: datetime, end: datetime, exclude_id: int | None = None) -> Booking | None:
    """An overlapping appointment that holds the provider's time: the exclusion constraint."""
    for b in bookings:
        if b.id != exclude_id and b.status in ACTIVE and clock.overlaps(start, end, b.start, b.end):
            return b
    return None


def free_intervals(ref: Ref, provider: Provider, key: str, leaves: list[tuple[datetime, datetime]],
                   bookings: list[Booking], busy_statuses: tuple[str, ...] = FREE_BUSY) -> list[Interval]:
    """Unbooked time in a provider's day: the session less holds, leave and appointments."""
    day = roster_day(ref, provider, key)
    if not day:
        return []
    tz = ref.clinics[provider.clinic_id].tz
    blocked = merge_intervals(
        [(w.start, w.end) for w in held_windows(ref, provider, day)]
        + leave_on(leaves, key, tz)
        + [(clock.minutes_of_day(b.start, tz), clock.minutes_of_day(b.end, tz)) for b in bookings if b.status in busy_statuses])
    out: list[Interval] = []
    cursor = clock.hm_to_minutes(day.start)
    end = clock.hm_to_minutes(day.end)
    for a, b in blocked:
        if b <= cursor:
            continue
        if a >= end:
            break
        if a > cursor:
            out.append((cursor, min(a, end)))
        cursor = max(cursor, b)
    if cursor < end:
        out.append((cursor, end))
    return out


def slot_count(intervals: list[Interval], slot_minutes: int = STANDARD_SLOT) -> int:
    """How many standard 20-minute slots fit in the intervals."""
    return sum((b - a) // slot_minutes for a, b in intervals)


def slots_for(ref: Ref, provider_id: int, service_id: int, key: str, now: datetime, window_weeks: int,
              bookings: list[Booking], leaves: list[tuple[datetime, datetime]],
              exclude_id: int | None = None) -> dict:
    """Bookable start times for one provider, service and day.

    A fixed grid stepped by the service length, with taken grid times greyed out, plus any
    free start times that pack in after existing appointments, holds or leave.
    """
    provider = ref.providers[provider_id]
    service = ref.services[service_id]
    duration = service_minutes(service, key)
    day = roster_day(ref, provider, key)
    if not day:
        return {"rostered": False, "duration": duration, "slots": []}

    tz = ref.clinics[provider.clinic_id].tz
    s, e = clock.hm_to_minutes(day.start), clock.hm_to_minutes(day.end)
    held = held_windows(ref, provider, day)
    leave = leave_on(leaves, key, tz)
    busy = [(clock.minutes_of_day(b.start, tz), clock.minutes_of_day(b.end, tz))
            for b in bookings if b.id != exclude_id and b.status in ACTIVE]

    day_start = clock.local_midnight(key, tz)
    window_end = now + timedelta(weeks=window_weeks)
    today = clock.day_key(now, tz)
    now_min = clock.minutes_of_day(now, tz) if key == today else (24 * 60 if key < today else -1)
    beyond_window = day_start > window_end

    def at(m: int) -> str:
        return clock.iso(day_start + timedelta(minutes=m))

    def reason_at(m: int) -> str | None:
        if beyond_window:
            return "window"
        if m < now_min:
            return "past"
        if any(clock.overlaps(m, m + duration, a, b) for a, b in leave):
            return "leave"
        if any(clock.overlaps(m, m + duration, a, b) for a, b in busy):
            return "taken"
        return None

    grid: list[int] = []
    cursor = s
    while cursor + duration <= e:
        blocking = next((w for w in held if clock.overlaps(cursor, cursor + duration, w.start, w.end)), None)
        if blocking:
            cursor = max(cursor + 5, blocking.end)
            continue
        grid.append(cursor)
        cursor += duration

    result: dict[int, dict] = {}
    for m in grid:
        reason = reason_at(m)
        if reason == "past":
            continue
        result[m] = {"startAt": at(m), "endAt": at(m + duration), "available": reason is None, "reason": reason}

    # Free start times that pack in after an appointment ends or a hold or leave finishes.
    anchors = sorted(m for m in [b for _, b in busy] + [w.end for w in held] + [b for _, b in leave] if s <= m < e)
    for start in anchors:
        m = start
        while m + duration <= e:
            if any(clock.overlaps(m, m + duration, w.start, w.end) for w in held) or reason_at(m):
                break
            free_grid = [g for g, v in result.items() if v["available"]]
            if not any(clock.overlaps(m, m + duration, g, g + duration) for g in free_grid):
                result[m] = {"startAt": at(m), "endAt": at(m + duration), "available": True, "reason": None}
            m += duration

    return {"rostered": True, "duration": duration, "slots": [result[m] for m in sorted(result)]}


def slot_problem(ref: Ref, provider_id: int, service_id: int, start: datetime, now: datetime, window_weeks: int,
                 leaves: list[tuple[datetime, datetime]]) -> str | None:
    """Why a requested time cannot be booked (422), or None when it is a valid slot."""
    provider = ref.providers[provider_id]
    service = ref.services[service_id]
    tz = ref.clinics[provider.clinic_id].tz
    key = clock.day_key(start, tz)
    duration = service_minutes(service, key)
    if not provider.active:
        return f"{provider.code} is not active."
    if not service.active:
        return f"{service.name} is not offered at the moment."
    if provider_id not in service.provider_ids:
        return f"{provider.code} does not offer {service.name}."
    if start < now:
        return "That time has already passed."
    if start > now + timedelta(weeks=window_weeks):
        return f"That date is past the {window_weeks}-week booking window."
    day = roster_day(ref, provider, key)
    if not day:
        return f"{provider.code} is not rostered on that day."
    m = clock.minutes_of_day(start, tz)
    if m < clock.hm_to_minutes(day.start) or m + duration > clock.hm_to_minutes(day.end):
        return f"That time falls outside {provider.code}'s roster."
    hold = next((w for w in held_windows(ref, provider, day) if clock.overlaps(m, m + duration, w.start, w.end)), None)
    if hold:
        if hold.kind == "break":
            return f"That time overlaps {provider.code}'s break."
        return "That time is held for walk-ins and cannot be booked ahead."
    if any(clock.overlaps(m, m + duration, a, b) for a, b in leave_on(leaves, key, tz)):
        return f"{provider.code} is on leave at that time."
    return None
