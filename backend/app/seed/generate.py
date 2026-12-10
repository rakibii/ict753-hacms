"""Builds the synthetic dataset in memory.

* Twelve months of history: Monday-to-Friday clinics (Gosford also on Saturday), about 18% of
  slots left unbooked, quieter December and January, and no-shows that rise with booking lead
  time (Dantas et al., 2018). Reminders lower the no-show rate, which the capacity-planning
  engine models.
* The live schedule: two weeks back and six weeks ahead of today, with check-ins, outcomes,
  reminders and follow-ups, as a working clinic would have them.
* A short audit trail and four saved scenario runs (written after loading, see load.py).

The main random stream reproduces frontend/src/lib/mock/history.ts and seed.ts draw for draw,
so the API and the mock API show the same appointments and KPIs for the same day. Fields the
mock's history does not need (who booked, the patient, arrival times) come from a second
stream so the first stays identical.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from .. import clock
from ..reference import Clinic, Provider, Ref, RosterDay, Service
from ..scheduling import held_windows, merge_intervals, roster_day, rostered_minutes
from ..util import js_round
from . import data
from .rng import Rng, gamma2, int_between, pick, poisson, seeded

HISTORY_DAYS = 365
LIVE_PAST_DAYS = 14
FUTURE_DAYS = 41
FIRST_APPOINTMENT_ID = 44001

HOUR_FACTOR = {7: 1.18, 8: 1.16, 9: 1.0, 10: 0.94, 11: 0.95, 13: 0.96, 14: 1.0, 15: 1.06, 16: 1.14, 17: 1.18}
WEEKDAY_FACTOR = {1: 1.03, 2: 0.99, 3: 1.02, 4: 0.98, 5: 0.98, 6: 1.04}
SERVICE_FACTOR = {"Initial consultation": 0.9, "Review": 1.08, "Physiotherapy": 1.0}
BASE_NO_SHOW = 0.17
LATE_CANCEL_RATE = 0.065
CANCEL_RATE = 0.03
REMINDED_FACTOR = 0.85
UNREMINDED_FACTOR = 1.225

SETTINGS = {"reminderHours": 48, "lateCancelHours": 24, "noShowPromptMinutes": 15}

MINUTE = timedelta(minutes=1)
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)


def no_show_probability(lead: int, reminded: bool, hour: int, weekday: int, service: str) -> float:
    base = min(0.45, BASE_NO_SHOW * (1 + lead / 45))
    return (base * (REMINDED_FACTOR if reminded else UNREMINDED_FACTOR) * HOUR_FACTOR.get(hour, 1)
            * WEEKDAY_FACTOR.get(weekday, 1) * SERVICE_FACTOR.get(service, 1))


def pick_service(rng: Rng, discipline: str) -> tuple[str, int]:
    """GPs see 30% initial consultations and 70% reviews."""
    if discipline == data.PHYSIO:
        return "Physiotherapy", 30
    return ("Initial consultation", 45) if rng() < 0.3 else ("Review", 20)


def fill_rate(offset: int) -> float:
    if offset <= 0:
        return 0.84
    if offset <= 7:
        return 0.78
    if offset <= 14:
        return 0.62
    if offset <= 21:
        return 0.44
    if offset <= 28:
        return 0.3
    if offset <= 35:
        return 0.18
    return 0.1


def reference() -> Ref:
    """The seed's reference data as the scheduling rules read it."""
    clinics = {c["id"]: Clinic(c["id"], c["name"], c["short"], data.TIMEZONE, c["open_days"], c["opens"], c["closes"],
                               c["walk_in_slots"], c["walk_in_start"], c["walk_in_end"]) for c in data.CLINICS}
    providers = {p["id"]: Provider(p["id"], p["clinic_id"], p["code"], p["discipline"], True) for p in data.PROVIDERS}
    services = {s["id"]: Service(s["id"], s["clinic_id"], s["name"], s["short"], [(data.DURATIONS_FROM, s["minutes"])],
                                 True, list(s["provider_ids"])) for s in data.SERVICES}
    rosters = {pid: {d["weekday"]: RosterDay(d["weekday"], d["start"], d["end"], d.get("break_start"), d.get("break_end"))
                     for d in days} for pid, days in data.ROSTERS.items()}
    return Ref(clinics, providers, services, rosters)


@dataclass
class Dataset:
    anchor: str
    now: datetime
    appointments: list[tuple] = field(default_factory=list)
    events: list[tuple] = field(default_factory=list)
    reminders: list[tuple] = field(default_factory=list)
    follow_ups: list[tuple] = field(default_factory=list)
    audit: list[tuple] = field(default_factory=list)
    capacity: list[tuple] = field(default_factory=list)
    unserved: list[tuple] = field(default_factory=list)


class _Builder:
    def __init__(self, now: datetime, tz: ZoneInfo) -> None:
        self.now = now
        self.tz = tz
        self.anchor = clock.day_key(now, tz)
        self.ref = reference()
        self.ds = Dataset(anchor=self.anchor, now=now)
        self.service_by_name = {(s.clinic_id, s.name): s for s in self.ref.services.values()}

    # ------------------------------------------------------------ people

    def reception_by(self, clinic_id: int, r: Rng) -> int:
        """Who made a booking or recorded an outcome. Dana Whitfield does most of Woy Woy's."""
        staff = [i + 1 for i, u in enumerate(data.USERS) if u[3] == clinic_id and u[2] == "reception" and u[5]]
        if clinic_id == 1 and r() < 0.4:
            return 1
        return pick(r, staff)

    @staticmethod
    def provider_account(provider_id: int) -> int | None:
        for i, u in enumerate(data.USERS):
            if u[4] == provider_id:
                return i + 1
        return None

    def event(self, appointment_id: int, at: datetime, by: int | None, label: str, tone: str,
              old: str | None, new: str | None, detail: str | None = None) -> None:
        self.ds.events.append((appointment_id, old, new, by, at, label, tone, detail))

    # ------------------------------------------------------------ twelve months of history

    def history(self) -> None:
        rng = seeded(f"history:{self.anchor}")
        extra = seeded(f"history-extra:{self.anchor}")
        start_key = clock.add_days(self.anchor, -(HISTORY_DAYS + LIVE_PAST_DAYS))
        end_key = clock.add_days(self.anchor, -LIVE_PAST_DAYS)
        next_id = 1
        for key in clock.day_range(start_key, end_key):
            wd = clock.weekday(key)
            seasonal = 0.75 if int(key[5:7]) in (12, 1) else 1
            if wd == 1:
                for c in data.CLINICS:
                    count = poisson(rng, 2.6)
                    self.ds.unserved.extend((c["id"], key) for _ in range(count))
            day_start = clock.local_midnight(key, self.tz)
            for provider in self.ref.providers.values():
                clinic = self.ref.clinics[provider.clinic_id]
                if wd not in clinic.open_days:
                    continue
                day = self.ref.rosters.get(provider.id, {}).get(wd)
                if not day:
                    continue
                s, e = clock.hm_to_minutes(day.start), clock.hm_to_minutes(day.end)
                holds = [(clock.hm_to_minutes(clinic.walk_in_start), clock.hm_to_minutes(clinic.walk_in_end))]
                if day.break_start and day.break_end:
                    holds.append((clock.hm_to_minutes(day.break_start), clock.hm_to_minutes(day.break_end)))
                merged = merge_intervals([(max(s, a), min(e, b)) for a, b in holds if min(e, b) > max(s, a)])
                cursor = s
                while cursor < e:
                    hold = next((h for h in merged if h[0] <= cursor < h[1]), None)
                    if hold:
                        cursor = hold[1]
                        continue
                    name, minutes = pick_service(rng, provider.discipline)
                    end = cursor + minutes
                    if end > e:
                        break
                    clash = next((h for h in merged if clock.overlaps(cursor, end, h[0], h[1])), None)
                    if clash:
                        cursor = clash[1]
                        continue
                    if rng() < 0.18 * (2 - seasonal):
                        cursor = end
                        continue
                    lead = math.floor(gamma2(rng, 7))
                    rem = lead >= 2 and rng() < 0.62
                    hour = cursor // 60
                    p_no_show = no_show_probability(lead, rem, hour, wd, name)
                    roll = rng()
                    if roll < CANCEL_RATE:
                        status = "cancelled"
                    elif roll < CANCEL_RATE + LATE_CANCEL_RATE:
                        status = "late_cancelled"
                    elif roll < CANCEL_RATE + LATE_CANCEL_RATE + p_no_show:
                        status = "no_show"
                    else:
                        status = "attended"
                    delay = js_round(gamma2(rng, 3.7) * 10) / 10 if status == "attended" else None
                    self._history_row(next_id, provider, name, day_start + timedelta(minutes=cursor), minutes, lead,
                                      rem, status, delay, extra)
                    next_id += 1
                    cursor = end
        if next_id >= FIRST_APPOINTMENT_ID:  # pragma: no cover - guards the id ranges
            raise RuntimeError("history overlaps the live appointment ids")

    def _history_row(self, appt_id: int, provider: Provider, service_name: str, start: datetime, minutes: int,
                     lead: int, reminded: bool, status: str, delay: float | None, extra: Rng) -> None:
        service = self.service_by_name[(provider.clinic_id, service_name)]
        end = start + timedelta(minutes=minutes)
        if lead == 0:
            booked_at = start - int_between(extra, 30, 300) * MINUTE
        else:
            booked_at = start - lead * DAY - int_between(extra, 0, 8) * HOUR
        booked_by = self.reception_by(provider.clinic_id, extra)
        reception = self.reception_by(provider.clinic_id, extra)
        patient = int_between(extra, 1, data.SEEDED_PATIENTS)
        arrived_at = seen_at = status_at = None
        cancel_reason = None
        status_by = reception
        self.event(appt_id, booked_at, booked_by, "Booked", "teal", None, "booked")
        if status == "attended":
            arrived_at = start - int_between(extra, 0, 15) * MINUTE
            seen_at = start + timedelta(minutes=delay or 0)
            status_at = end + int_between(extra, 0, 10) * MINUTE
            status_by = self.provider_account(provider.id) or reception
            self.event(appt_id, arrived_at, reception, "Checked in", "teal", "booked", "arrived")
            self.event(appt_id, status_at, status_by, "Marked attended", "teal", "arrived", "attended")
        elif status == "no_show":
            status_at = start + (SETTINGS["noShowPromptMinutes"] + int_between(extra, 0, 45)) * MINUTE
            self.event(appt_id, status_at, reception, "No-show recorded", "red", "booked", "no_show")
        else:
            notice = (24 + int_between(extra, 0, 72)) if status == "cancelled" else int_between(extra, 1, 23)
            status_at = max(booked_at + MINUTE, start - notice * HOUR)
            cancel_reason = pick(extra, data.CANCEL_REASONS)
            label, tone = ("Cancelled", "grey") if status == "cancelled" else ("Late cancelled", "amber")
            self.event(appt_id, status_at, reception, label, tone, "booked", status, cancel_reason)
        if reminded:
            send_at = start - SETTINGS["reminderHours"] * HOUR
            channel = "sms" if extra() < 0.72 else "email"
            self.ds.reminders.append((appt_id, channel, booked_at, "sent", send_at, 1, send_at))
        self.ds.appointments.append((appt_id, provider.clinic_id, service.id, provider.id, patient, start, end, booked_at,
                                     status, booked_by, arrived_at, seen_at, status_at, status_by, cancel_reason, None))

    # ------------------------------------------------------------ the live schedule

    def live(self) -> Rng:
        rng = seeded(f"live:{self.anchor}")
        now = self.now
        drafts: list[dict] = []
        for offset in range(-LIVE_PAST_DAYS, FUTURE_DAYS + 1):
            key = clock.add_days(self.anchor, offset)
            fill = fill_rate(offset)
            day_start = clock.local_midnight(key, self.tz)
            for provider in self.ref.providers.values():
                day = roster_day(self.ref, provider, key)
                if not day:
                    continue
                s, e = clock.hm_to_minutes(day.start), clock.hm_to_minutes(day.end)
                holds = merge_intervals([(w.start, w.end) for w in held_windows(self.ref, provider, day)])
                cursor = s
                while cursor < e:
                    hold = next((h for h in holds if h[0] <= cursor < h[1]), None)
                    if hold:
                        cursor = hold[1]
                        continue
                    name, minutes = pick_service(rng, provider.discipline)
                    end = cursor + minutes
                    if end > e:
                        break
                    clash = next((h for h in holds if clock.overlaps(cursor, end, h[0], h[1])), None)
                    if clash:
                        cursor = clash[1]
                        continue
                    if rng() > fill:
                        cursor = end
                        continue
                    service = self.service_by_name[(provider.clinic_id, name)]
                    start = day_start + timedelta(minutes=cursor)
                    finish = start + timedelta(minutes=minutes)
                    if start < now:
                        lead = math.floor(gamma2(rng, 7))
                        if lead == 0:
                            booked_at = start - int_between(rng, 30, 300) * MINUTE
                        else:
                            booked_at = start - lead * DAY - int_between(rng, 0, 8) * HOUR
                        booked_at = min(booked_at, now - MINUTE, start - MINUTE)
                    else:
                        days_ago = math.floor(gamma2(rng, 4))
                        booked_at = now - days_ago * DAY - int_between(rng, 5, 600) * MINUTE
                        booked_at = max(booked_at, start - 90 * DAY)
                    drafts.append({"clinic_id": provider.clinic_id, "provider_id": provider.id, "service_id": service.id,
                                   "service_name": name, "start": start, "end": finish, "booked_at": booked_at,
                                   "booked_by": self.reception_by(provider.clinic_id, rng)})
                    cursor = end
        drafts.sort(key=lambda d: d["booked_at"])

        prompt = SETTINGS["noShowPromptMinutes"] * MINUTE
        for i, d in enumerate(drafts):
            appt_id = FIRST_APPOINTMENT_ID + i
            start, end, booked_at = d["start"], d["end"], d["booked_at"]
            key = clock.day_key(start, self.tz)
            lead = max(0, math.floor((start - booked_at) / DAY))
            patient = int_between(rng, 1, data.SEEDED_PATIENTS)
            arrived_at = seen_at = None
            cancel_reason = None

            reminder: list | None = None
            if rng() < 0.9:
                send_at = start - SETTINGS["reminderHours"] * HOUR
                channel = "sms" if rng() < 0.72 else "email"
                if send_at >= booked_at:
                    state = ("sent" if rng() < 0.97 else "failed") if send_at <= now else "queued"
                    reminder = [appt_id, channel, booked_at, state, send_at, 0 if state == "queued" else 1,
                                None if state == "queued" else send_at]
                else:
                    reminder = [appt_id, channel, booked_at, "skipped", send_at, 0, None]

            reminded = reminder is not None and reminder[3] == "sent"
            local_start = start.astimezone(self.tz)
            p_no_show = no_show_probability(lead, reminded, local_start.hour, clock.weekday(key), d["service_name"])
            reception = self.reception_by(d["clinic_id"], rng)
            status = "booked"
            status_at: datetime | None = None

            def cancel_at(target: datetime, booked_at: datetime = booked_at, start: datetime = start) -> tuple[str, datetime]:
                nonlocal cancel_reason
                when = max(booked_at + MINUTE, target)
                cancel_reason = pick(rng, data.CANCEL_REASONS)
                late = start - when < SETTINGS["lateCancelHours"] * HOUR
                return ("late_cancelled" if late else "cancelled"), when

            if end + 10 * MINUTE <= now:
                roll = rng()
                if key == self.anchor and roll < 0.04:
                    status = "booked"  # finished but no outcome recorded yet: shows on the attendance list
                elif roll < 0.03:
                    status, status_at = cancel_at(start - (24 + int_between(rng, 0, 72)) * HOUR)
                elif roll < 0.095:
                    status, status_at = cancel_at(start - int_between(rng, 1, 23) * HOUR)
                elif roll < 0.095 + p_no_show:
                    status = "no_show"
                    status_at = min(now - MINUTE, start + prompt + int_between(rng, 0, 45) * MINUTE)
                else:
                    status = "attended"
                    arrived_at = start - int_between(rng, 0, 15) * MINUTE
                    seen_at = start + timedelta(seconds=js_round(gamma2(rng, 3.7) * 60))
                    status_at = min(now - MINUTE, end + int_between(rng, 0, 10) * MINUTE)
            elif start <= now:
                if rng() < 0.75:
                    status = "arrived"
                    arrived_at = start - int_between(rng, 0, 12) * MINUTE
            elif start - now <= 20 * MINUTE:
                if rng() < 0.35:
                    status = "arrived"
                    arrived_at = max(start - 25 * MINUTE, now - int_between(rng, 0, 10) * MINUTE)
            elif rng() < 0.025:
                status, status_at = cancel_at(booked_at + rng() * max(MINUTE, now - booked_at))

            self.event(appt_id, booked_at, d["booked_by"], "Booked", "teal", None, "booked")
            if arrived_at is not None:
                self.event(appt_id, arrived_at, reception, "Checked in", "teal", "booked", "arrived")
            provider_user = self.provider_account(d["provider_id"]) or reception
            if status == "attended":
                self.event(appt_id, status_at, provider_user, "Marked attended", "teal",
                           "arrived" if arrived_at else "booked", "attended")
            elif status == "no_show":
                self.event(appt_id, status_at, reception, "No-show recorded", "red", "booked", "no_show")
            elif status in ("cancelled", "late_cancelled"):
                label, tone = ("Cancelled", "grey") if status == "cancelled" else ("Late cancelled", "amber")
                self.event(appt_id, status_at, reception, label, tone, "booked", status, cancel_reason)
                if reminder and reminder[3] == "queued" and reminder[4] > status_at:
                    reminder[3] = "withdrawn"
                    reminder[6] = status_at
            if reminder:
                self.ds.reminders.append(tuple(reminder))
            status_by = None
            if status_at is not None:
                status_by = provider_user if status == "attended" else reception

            needs_follow_up = status in ("no_show", "late_cancelled") or (status == "cancelled" and rng() < 0.3)
            if needs_follow_up and status_at is not None:
                closed_at = close_reason = closed_by = None
                if status_at < now - 20 * HOUR and rng() < 0.9:
                    closed_at = min(now - MINUTE, status_at + int_between(rng, 1, 20) * HOUR)
                    close_reason = pick(rng, data.CLOSE_REASONS)
                    closed_by = reception
                self.ds.follow_ups.append((appt_id, d["clinic_id"], status, status_at, closed_at, close_reason, closed_by))

            self.ds.appointments.append((appt_id, d["clinic_id"], d["service_id"], d["provider_id"], patient, start, end,
                                         booked_at, status, d["booked_by"], arrived_at, seen_at, status_at, status_by,
                                         cancel_reason, None))
        return rng

    # ------------------------------------------------------------ audit trail

    def audit(self, rng: Rng) -> None:
        now = self.now
        since = now - 36 * HOUR
        out: list[tuple] = []
        clinic_of = {a[0]: a[1] for a in self.ds.appointments}
        for a in self.ds.appointments:
            if a[0] >= FIRST_APPOINTMENT_ID and since <= a[7] <= now:
                out.append((a[7], a[9], "appointment:create", "appointment", str(a[0]), "allowed", a[1], None))
        for e in self.ds.events:
            appt_id, _old, _new, by, at, label, _tone, _detail = e
            if appt_id < FIRST_APPOINTMENT_ID or label == "Booked" or not (since <= at <= now):
                continue
            action = "appointment:update" if label in ("Cancelled", "Late cancelled") else "attendance:record"
            out.append((at, by, action, "appointment", str(appt_id), "allowed", clinic_of[appt_id], {"change": label}))

        today = self.anchor
        yesterday = clock.add_days(today, -1)

        def morning(key: str, hm: str) -> datetime:
            return clock.at(key, hm, self.tz)

        user_clinic = {i + 1: u[3] for i, u in enumerate(data.USERS)}
        for back in range(3):
            key = clock.add_days(today, -back)
            for user_id in (1, 2, 3, 4, 7):
                t = morning(key, "08:00") + int_between(rng, 0, 50) * MINUTE
                if t <= now:
                    out.append((t, user_id, "auth:sign_in", "session", None, "allowed", user_clinic[user_id], None))

        gosford = next((a for a in self.ds.appointments
                        if a[0] >= FIRST_APPOINTMENT_ID and a[1] == 2 and a[8] == "booked" and a[5] > now), None)
        fixed = [
            (morning(yesterday, "09:30"), 2, "roster:manage", "provider", "prov 01", "allowed", 1,
             {"change": "Weekly pattern reviewed"}),
            (morning(yesterday, "09:52"), 4, "analytics:read", "kpis", "clinic 2", "denied", 2,
             {"reason": "role or clinic scope"}),
            (morning(clock.add_days(today, -2), "08:14"), 6, "auth:sign_in", "session", None, "denied", 2,
             {"reason": "account disabled"}),
            (morning(clock.add_days(today, -1), "16:20"), 7, "settings:update", "settings", "reminderHours", "allowed",
             None, {"key": "reminderHours", "from": "24", "to": "48"}),
            (morning(clock.add_days(today, -5), "11:05"), 7, "settings:update", "settings", "bookingWindowWeeks",
             "allowed", None, {"key": "bookingWindowWeeks", "from": "8", "to": "12"}),
        ]
        if gosford:
            fixed += [
                (morning(yesterday, "10:41"), 1, "appointment:read", "appointment", str(gosford[0]), "denied", 2,
                 {"reason": "role or clinic scope"}),
                (morning(yesterday, "10:41") + timedelta(seconds=20), 1, "appointment:update", "appointment",
                 str(gosford[0]), "denied", 2, {"reason": "role or clinic scope"}),
            ]
        out.extend(e for e in fixed if e[0] <= now)
        out.sort(key=lambda e: clock.iso(e[0]))
        self.ds.audit = [(by, action, entity, entity_id, outcome, at, None if detail is None else json.dumps(detail), clinic)
                         for at, by, action, entity, entity_id, outcome, clinic, detail in out]

    # ------------------------------------------------------------ capacity

    def capacity(self) -> None:
        start_key = clock.add_days(self.anchor, -(HISTORY_DAYS + LIVE_PAST_DAYS))
        for key in clock.day_range(start_key, self.anchor):
            for provider in self.ref.providers.values():
                minutes = rostered_minutes(self.ref, provider, key, [])
                if minutes > 0:
                    self.ds.capacity.append((provider.id, key, provider.clinic_id, minutes))


def build(now: datetime, tz: ZoneInfo) -> Dataset:
    b = _Builder(now, tz)
    b.history()
    rng = b.live()
    b.audit(rng)
    b.capacity()
    return b.ds
