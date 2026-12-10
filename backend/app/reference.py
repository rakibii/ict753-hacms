"""Reference data the scheduling rules read: clinics, providers, services and roster patterns.

It is small (dozens of rows), so each request loads a fresh snapshot.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import Connection

from . import clock
from .db import rows


@dataclass
class Clinic:
    id: int
    name: str
    short_name: str
    tz_name: str
    open_days: list[int]
    opens: str
    closes: str
    walk_in_slots: int
    walk_in_start: str
    walk_in_end: str

    @property
    def tz(self) -> ZoneInfo:
        return clock.zone(self.tz_name)


@dataclass
class Provider:
    id: int
    clinic_id: int
    code: str
    discipline: str
    active: bool


@dataclass
class RosterDay:
    weekday: int
    start: str
    end: str
    break_start: str | None = None
    break_end: str | None = None


@dataclass
class Service:
    id: int
    clinic_id: int
    name: str
    short_name: str
    durations: list[tuple[str, int]]  # (effective from, minutes), oldest first
    active: bool
    provider_ids: list[int] = field(default_factory=list)


@dataclass
class Ref:
    clinics: dict[int, Clinic]
    providers: dict[int, Provider]
    services: dict[int, Service]
    rosters: dict[int, dict[int, RosterDay]]

    def clinic_of(self, provider: Provider) -> Clinic:
        return self.clinics[provider.clinic_id]

    def providers_at(self, clinic_id: int) -> list[Provider]:
        return [p for p in self.providers.values() if p.clinic_id == clinic_id]

    def services_at(self, clinic_id: int) -> list[Service]:
        return [s for s in self.services.values() if s.clinic_id == clinic_id]


def load_ref(conn: Connection) -> Ref:
    clinics = {
        r["clinic_id"]: Clinic(
            id=r["clinic_id"], name=r["name"], short_name=r["short_name"], tz_name=r["timezone"],
            open_days=sorted(int(d) for d in r["open_days"]), opens=clock.hm(r["opens_at"]),
            closes=clock.hm(r["closes_at"]), walk_in_slots=r["walk_in_slots"],
            walk_in_start=clock.hm(r["walk_in_start"]), walk_in_end=clock.hm(r["walk_in_end"]))
        for r in rows(conn, "SELECT * FROM clinic ORDER BY clinic_id")
    }
    providers = {
        r["provider_id"]: Provider(id=r["provider_id"], clinic_id=r["clinic_id"], code=r["full_name"],
                                   discipline=r["discipline"], active=r["active"])
        for r in rows(conn, "SELECT provider_id, clinic_id, full_name, discipline, active FROM provider ORDER BY provider_id")
    }
    services = {
        r["service_id"]: Service(id=r["service_id"], clinic_id=r["clinic_id"], name=r["name"],
                                 short_name=r["short_name"], durations=[], active=r["active"])
        for r in rows(conn, "SELECT service_id, clinic_id, name, short_name, active FROM service ORDER BY service_id")
    }
    for r in rows(conn, "SELECT service_id, effective_from, minutes FROM service_duration ORDER BY service_id, effective_from"):
        if r["service_id"] in services:
            services[r["service_id"]].durations.append((r["effective_from"].isoformat(), r["minutes"]))
    for r in rows(conn, "SELECT service_id, provider_id FROM provider_service ORDER BY provider_id"):
        if r["service_id"] in services:
            services[r["service_id"]].provider_ids.append(r["provider_id"])
    rosters: dict[int, dict[int, RosterDay]] = {}
    for r in rows(conn, "SELECT * FROM roster_pattern ORDER BY provider_id, weekday"):
        rosters.setdefault(r["provider_id"], {})[r["weekday"]] = RosterDay(
            weekday=r["weekday"], start=clock.hm(r["starts"]), end=clock.hm(r["ends"]),
            break_start=clock.hm(r["break_starts"]), break_end=clock.hm(r["break_ends"]))
    return Ref(clinics=clinics, providers=providers, services=services, rosters=rosters)


# ---------------------------------------------------------------- per-day facts loaded on demand

@dataclass
class Booking:
    """The part of an appointment the scheduling rules need."""
    id: int
    provider_id: int
    start: datetime
    end: datetime
    status: str


def bookings_between(conn: Connection, provider_ids: list[int], start: datetime, end: datetime) -> dict[int, list[Booking]]:
    """Appointments that start in [start, end), grouped by provider, earliest first."""
    out: dict[int, list[Booking]] = {pid: [] for pid in provider_ids}
    if not provider_ids:
        return out
    for r in rows(conn, """
            SELECT appointment_id, provider_id, starts_at, ends_at, status::text AS status
            FROM appointment
            WHERE provider_id = ANY(:ids) AND starts_at >= :start AND starts_at < :end
            ORDER BY starts_at, appointment_id""", ids=provider_ids, start=start, end=end):
        out[r["provider_id"]].append(Booking(r["appointment_id"], r["provider_id"], r["starts_at"], r["ends_at"], r["status"]))
    return out


def leave_between(conn: Connection, provider_ids: list[int], start: datetime, end: datetime) -> dict[int, list[tuple[datetime, datetime]]]:
    """Leave (pending or applied) that touches [start, end), grouped by provider."""
    out: dict[int, list[tuple[datetime, datetime]]] = {pid: [] for pid in provider_ids}
    if not provider_ids:
        return out
    for r in rows(conn, """
            SELECT provider_id, starts_at, ends_at FROM provider_leave
            WHERE provider_id = ANY(:ids) AND starts_at < :end AND ends_at > :start
            ORDER BY starts_at""", ids=provider_ids, start=start, end=end):
        out[r["provider_id"]].append((r["starts_at"], r["ends_at"]))
    return out
