"""Text the API writes into history entries, audit details and exports.

Matches frontend/src/lib/format.ts, so an entry reads the same whichever side wrote it.
"""
from __future__ import annotations

from datetime import date, datetime
from zoneinfo import ZoneInfo

from .util import js_round

WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December"]

STATUS_LABEL = {
    "booked": "Booked",
    "arrived": "Checked in",
    "attended": "Attended",
    "cancelled": "Cancelled",
    "late_cancelled": "Late cancelled",
    "no_show": "No-show",
}

CHANNEL_LABEL = {"sms": "SMS", "email": "Email"}


def _local(value: datetime | str, tz: ZoneInfo) -> datetime | date:
    if isinstance(value, str):
        return date.fromisoformat(value)
    return value.astimezone(tz)


def fmt_time(moment: datetime, tz: ZoneInfo) -> str:
    local = moment.astimezone(tz)
    return f"{local.hour:02d}:{local.minute:02d}"


def fmt_range(start: datetime, end: datetime, tz: ZoneInfo) -> str:
    return f"{fmt_time(start, tz)} – {fmt_time(end, tz)}"


def fmt_day_short(value: datetime | str, tz: ZoneInfo) -> str:
    """Tue 8 Dec"""
    d = _local(value, tz)
    return f"{WEEKDAYS[d.weekday()][:3]} {d.day} {MONTHS[d.month - 1][:3]}"


def fmt_day_month(value: datetime | str, tz: ZoneInfo, with_year: bool = False) -> str:
    """8 Dec, or 8 Dec 2026"""
    d = _local(value, tz)
    base = f"{d.day} {MONTHS[d.month - 1][:3]}"
    return f"{base} {d.year}" if with_year else base


def describe_assumptions(a: dict, b: dict) -> str:
    """Reminders 95%, review 15 min, 3 walk-in slots: a run's assumptions against the baseline."""
    parts: list[str] = []
    if js_round(a["reminderCoverage"] * 100) != js_round(b["reminderCoverage"] * 100):
        parts.append(f"Reminders {js_round(a['reminderCoverage'] * 100)}%")
    if a["reviewMinutes"] != b["reviewMinutes"]:
        parts.append(f"review {a['reviewMinutes']} min")
    if a["walkInSlots"] != b["walkInSlots"]:
        parts.append(f"{a['walkInSlots']} walk-in slot{'' if a['walkInSlots'] == 1 else 's'}")
    if a["overbooking"]:
        parts.append("simulated overbooking, 2 peak no-show hours")
    if not parts:
        return "Baseline settings"
    text = ", ".join(parts)
    return text[0].upper() + text[1:]
