"""Helpers shared by the route handlers: input checks with the screens' messages, and lookups."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from .. import clock
from ..context import Ctx
from ..errors import fail
from ..views import appointment_row

HM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def num(value: Any, name: str, field: str | None = None) -> int:
    """A required whole number (accepts "12" as well as 12)."""
    extra = {"field": field} if field else {}
    if value is None or value == "" or isinstance(value, bool):
        fail(422, f"{name} is required.", **extra)
    try:
        number = float(value)
    except (TypeError, ValueError):
        fail(422, f"{name} is required.", **extra)
    if number != number or number in (float("inf"), float("-inf")):
        fail(422, f"{name} is required.", **extra)
    return int(number) if number.is_integer() else number  # type: ignore[return-value]


def number(value: Any, name: str) -> float:
    if value is None or value == "" or isinstance(value, bool):
        fail(422, f"{name} is required.")
    try:
        result = float(value)
    except (TypeError, ValueError):
        fail(422, f"{name} is required.")
    if result != result:
        fail(422, f"{name} is required.")
    return result


def text_value(value: Any, name: str, optional: bool = False, max_len: int = 500, field: str | None = None) -> str:
    extra = {"field": field} if field else {}
    if value is None or value == "":
        if optional:
            return ""
        fail(422, f"{name} is required.", **extra)
    if not isinstance(value, str):
        fail(422, f"{name} must be text.", **extra)
    if len(value) > max_len:
        fail(422, f"{name} must be {max_len} characters or fewer.", **extra)
    return value.strip()


def truthy(value: Any) -> bool:
    return value is True or value == "true"


def day_key_param(value: str | None, default: str, name: str = "Date") -> str:
    if value in (None, ""):
        return default
    if not clock.is_day_key(value):
        fail(422, f"{name} must be a date such as 2026-12-08.")
    return value


def day_bounds(key: str, tz: ZoneInfo) -> tuple[datetime, datetime]:
    start = clock.local_midnight(key, tz)
    return start, start + clock.DAY


def appointment_or_404(ctx: Ctx, appointment_id: int) -> dict[str, Any]:
    found = appointment_row(ctx.conn, appointment_id)
    if found is None:
        fail(404, "That appointment does not exist.")
    return found


def lock_appointment(ctx: Ctx, appointment_id: int) -> None:
    """Hold the row for the rest of the transaction, so two changes to one appointment queue up."""
    from sqlalchemy import text

    ctx.conn.execute(text("SELECT 1 FROM appointment WHERE appointment_id = :id FOR UPDATE"), {"id": appointment_id})


def csv_text(table: list[list[Any]]) -> str:
    def cell(v: Any) -> str:
        s = "" if v is None else str(v)
        return '"' + s.replace('"', '""') + '"' if re.search(r'[",\n]', s) else s
    return "\n".join(",".join(cell(v) for v in r) for r in table) + "\n"


def to_fixed(value: float, digits: int) -> str:
    """JavaScript's toFixed: rounds half away from zero on the printed digits."""
    from decimal import ROUND_HALF_UP, Decimal

    return str(Decimal(value).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))
