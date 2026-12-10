"""Policy settings (screen 25): the values, what each may be set to, and how each reads."""
from __future__ import annotations

from typing import Any

from sqlalchemy import Connection

from .db import rows

DEFAULTS: dict[str, Any] = {
    "lateCancelHours": 24,
    "bookingWindowWeeks": 12,
    "noShowPromptMinutes": 15,
    "reminderChannel": "sms",
    "reminderHours": 48,
    "reminderRetry": "once_1h",
    "idleSignOutMinutes": 30,
    "lockAfterFailedSignIns": 5,
}

ALLOWED: dict[str, list[Any]] = {
    "lateCancelHours": [12, 24, 48],
    "bookingWindowWeeks": [4, 8, 12, 16, 26],
    "noShowPromptMinutes": [10, 15, 20, 30],
    "reminderChannel": ["sms", "email"],
    "reminderHours": [24, 48, 72],
    "reminderRetry": ["none", "once_1h", "twice_1h"],
    "idleSignOutMinutes": [15, 30, 60],
    "lockAfterFailedSignIns": [3, 5, 10],
}

LABELS: dict[str, str] = {
    "lateCancelHours": "Late-cancellation notice",
    "bookingWindowWeeks": "Booking window",
    "noShowPromptMinutes": "No-show prompt",
    "reminderChannel": "Default channel",
    "reminderHours": "Send before appointment",
    "reminderRetry": "Retry failed reminders",
    "idleSignOutMinutes": "Sign out after inactivity",
    "lockAfterFailedSignIns": "Lock after failed sign-ins",
}

RETRIES = {"none": 0, "once_1h": 1, "twice_1h": 2}


def load(conn: Connection) -> dict[str, Any]:
    values = dict(DEFAULTS)
    for r in rows(conn, "SELECT key, value FROM policy_setting"):
        if r["key"] in values:
            values[r["key"]] = r["value"]
    return values


def coerce(key: str, raw: Any) -> Any:
    """The value as the setting stores it: a number for numeric settings, text otherwise."""
    if isinstance(ALLOWED[key][0], int):
        try:
            number = float(raw)
        except (TypeError, ValueError):
            return None
        return int(number) if number.is_integer() else number
    return raw


def setting_text(key: str, value: Any) -> str:
    if key in ("lateCancelHours", "reminderHours"):
        return f"{value} hours"
    if key == "bookingWindowWeeks":
        return f"{value} weeks"
    if key == "noShowPromptMinutes":
        return f"{value} min after start"
    if key == "idleSignOutMinutes":
        return f"{value} minutes"
    if key == "lockAfterFailedSignIns":
        return f"{value} attempts"
    if key == "reminderChannel":
        return "SMS" if value == "sms" else "Email"
    if key == "reminderRetry":
        return {"none": "Never", "once_1h": "Once, after 1 hour"}.get(value, "Twice, an hour apart")
    return str(value)
