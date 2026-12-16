"""The clock and local-date helpers.

Timestamps are stored in UTC (TIMESTAMPTZ). Business rules work in each clinic's local time
(Australia/Sydney for the demonstration clinics). Dates without a time are "day keys"
(yyyy-mm-dd), as in the web interface.

The clock can be pinned with HACMS_DEMO_NOW (for example 2026-12-08T09:12:00), so a recorded
demonstration always lands on a clinic day. It then runs on from that moment in real time.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo

UTC = timezone.utc
MINUTE = timedelta(minutes=1)
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)

_offset = timedelta(0)


@lru_cache
def zone(name: str) -> ZoneInfo:
    return ZoneInfo(name)


def configure(demo_now: str | None, tz_name: str) -> None:
    """Pin the clock to demo_now (local time unless it carries an offset)."""
    global _offset
    if not demo_now:
        _offset = timedelta(0)
        return
    pinned = datetime.fromisoformat(demo_now.replace("Z", "+00:00"))
    if pinned.tzinfo is None:
        pinned = pinned.replace(tzinfo=zone(tz_name))
    _offset = pinned.astimezone(UTC) - datetime.now(UTC)


def now() -> datetime:
    return datetime.now(UTC) + _offset


def set_now(moment: datetime | None) -> None:
    """Tests use this to fix the clock."""
    global _offset
    _offset = timedelta(0) if moment is None else moment.astimezone(UTC) - datetime.now(UTC)


# ---------------------------------------------------------------- day keys

def day_key(moment: datetime, tz: ZoneInfo) -> str:
    return moment.astimezone(tz).date().isoformat()


def add_days(key: str, days: int) -> str:
    return (date.fromisoformat(key) + timedelta(days=days)).isoformat()


def weekday(key: str) -> int:
    """ISO weekday: Monday = 1 ... Sunday = 7."""
    return date.fromisoformat(key).isoweekday()


def start_of_week(key: str) -> str:
    d = date.fromisoformat(key)
    return (d - timedelta(days=d.isoweekday() - 1)).isoformat()


def day_range(start: str, end: str) -> list[str]:
    """Day keys from start (inclusive) to end (exclusive)."""
    out: list[str] = []
    d, stop = date.fromisoformat(start), date.fromisoformat(end)
    while d < stop:
        out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def is_day_key(value: str) -> bool:
    try:
        date.fromisoformat(value)
    except (TypeError, ValueError):
        return False
    return len(value) == 10


# ---------------------------------------------------------------- times of day

def hm_to_minutes(hm: str) -> int:
    h, m = hm.split(":")[:2]
    return int(h) * 60 + int(m)


def minutes_to_hm(total: int) -> str:
    return f"{total // 60:02d}:{total % 60:02d}"


def hm(value: time | str | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value[:5]
    return f"{value.hour:02d}:{value.minute:02d}"


def local_midnight(key: str, tz: ZoneInfo) -> datetime:
    return datetime.combine(date.fromisoformat(key), time(0), tzinfo=tz).astimezone(UTC)


def from_minutes(key: str, minutes: float, tz: ZoneInfo) -> datetime:
    """Local midnight plus a number of minutes, in absolute time (as the web interface counts)."""
    return local_midnight(key, tz) + timedelta(minutes=minutes)


def at(key: str, hm_text: str, tz: ZoneInfo) -> datetime:
    """The local wall-clock time hm_text on the given day."""
    mins = hm_to_minutes(hm_text)
    return datetime.combine(date.fromisoformat(key), time(mins // 60, mins % 60), tzinfo=tz).astimezone(UTC)


def minutes_of_day(moment: datetime, tz: ZoneInfo) -> int:
    local = moment.astimezone(tz)
    return local.hour * 60 + local.minute


def overlaps(a_start, a_end, b_start, b_end) -> bool:
    return a_start < b_end and b_start < a_end


# ---------------------------------------------------------------- ISO text

def iso(moment: datetime | None) -> str | None:
    """The same shape as JavaScript's toISOString(): 2026-12-08T22:30:00.000Z."""
    if moment is None:
        return None
    u = moment.astimezone(UTC)
    return u.strftime("%Y-%m-%dT%H:%M:%S.") + f"{u.microsecond // 1000:03d}Z"


def parse_iso(value: object) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        moment = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is None:
        return None
    return moment.astimezone(UTC)
