"""Audit log.

Every permission decision and every change to an appointment is recorded, so an
outcome can always be traced back to an actor (non-functional requirement NFR-8).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone


@dataclass(frozen=True)
class AuditEvent:
    user_id: int | None
    action: str
    entity: str
    entity_id: str | None
    outcome: str                      # "allowed" or "denied"
    occurred_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    detail: dict | None = None


class AuditLog:
    """Append-only in memory; the production implementation writes to audit_event."""

    def __init__(self) -> None:
        self._events: list[AuditEvent] = []

    def record(self, **kwargs) -> AuditEvent:
        event = AuditEvent(**kwargs)
        self._events.append(event)
        return event

    def events(self) -> list[AuditEvent]:
        return list(self._events)

    def denials(self) -> list[AuditEvent]:
        return [e for e in self._events if e.outcome == "denied"]
