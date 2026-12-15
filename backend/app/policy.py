"""Policy settings: the values the booking, attendance and sign-in rules read.

The Policy settings screen, which changes them, is not in the 70% milestone build.
"""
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


def load(conn: Connection) -> dict[str, Any]:
    values = dict(DEFAULTS)
    for r in rows(conn, "SELECT key, value FROM policy_setting"):
        if r["key"] in values:
            values[r["key"]] = r["value"]
    return values
