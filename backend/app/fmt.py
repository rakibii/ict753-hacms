"""Text the API writes into history entries and audit details.

Matches frontend/src/lib/format.ts, so an entry reads the same whichever side wrote it.
"""
from __future__ import annotations

from datetime import date, datetime
from zoneinfo import ZoneInfo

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
