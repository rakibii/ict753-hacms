"""Reception: the daily dashboard, slots and the appointment lifecycle (screens 02 to 09 and 11).

Booking rules enforced here (screen inventory, "Business rules the screens assume"):
* a provider never holds two overlapping appointments: the database's exclusion constraint
  is the guarantee, and a clash is answered 409 with nothing written (acceptance scenario 1);
* attended cannot be recorded before the scheduled start without an override and a reason;
* cancelling with less notice than the policy records a late cancellation;
* reminders are queued ahead, skipped when the booking is too close, withdrawn on cancellation.
"""
from __future__ import annotations

import re
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .. import clock, kpi, reminders
from ..context import Actor, Ctx, signed_in, unit
from ..db import engine, row, scalar
from ..errors import ApiError, fail
from ..fmt import STATUS_LABEL, fmt_day_short, fmt_range, fmt_time
from ..reference import bookings_between, leave_between
from ..scheduling import (
    free_intervals, roster_day, service_minutes, slot_count, slot_problem, slots_for,
)
from ..schemas import (
    AppointmentView, BookingIn, BookingResult, CancelIn, DashboardToday, HistoryItem, OutcomeIn, OutcomeResult,
    RescheduleIn, SlotsResponse,
)
from ..util import js_round
from ..views import add_event, appointment_rows, appointment_view, history_for, to_view
from .common import appointment_or_404, day_bounds, day_key_param, lock_appointment, num, text_value, truthy

router = APIRouter(tags=["reception"])

ACTIVE_SQL = "('booked', 'arrived', 'attended')"


# ---------------------------------------------------------------- dashboard (screen 02)

@router.get("/dashboard/today", response_model=DashboardToday, summary="Today's appointments and figures for one clinic")
def dashboard(clinic: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        reminders.process_due(ctx.conn, ctx.now)
        clinic_id = ctx.clinic_for(clinic)
        ctx.require("dashboard:read", clinic_id, entity="dashboard", entity_id=clinic_id)
        ref = ctx.ref
        c = ref.clinics[clinic_id]
        tz = c.tz
        key = clock.day_key(ctx.now, tz)
        start, end = day_bounds(key, tz)
        providers = ref.providers_at(clinic_id)
        ids = [p.id for p in providers]
        bookings = bookings_between(ctx.conn, ids, start, end)
        leaves = leave_between(ctx.conn, ids, start, end)
        rostered = [p for p in providers if roster_day(ref, p, key)]
        todays = appointment_rows(ctx.conn, "clinic_id = :c AND starts_at >= :start AND starts_at < :end",
                                  order="starts_at, provider_id", c=clinic_id, start=start, end=end)

        live = [a for a in todays if a["status"] not in ("cancelled", "late_cancelled")]
        unused = sum(slot_count(free_intervals(ref, p, key, leaves[p.id], bookings[p.id])) for p in rostered)
        rate = kpi.clinic_no_show_rate(ctx.conn, clinic_id, key)
        still_booked = sum(a["status"] == "booked" for a in live)
        recorded_no_shows = sum(a["status"] == "no_show" for a in live)
        estimated = recorded_no_shows + js_round(still_booked * rate)
        avg_minutes = (sum((a["ends_at"] - a["starts_at"]) / clock.MINUTE for a in live) / len(live)) if live else 20
        t_start, t_end = day_bounds(clock.add_days(key, 1), tz)
        due_tomorrow = scalar(ctx.conn, """
            SELECT count(*) FROM reminder r JOIN appointment a ON a.appointment_id = r.appointment_id
            WHERE a.clinic_id = :c AND r.simulated_state = 'queued' AND r.send_at >= :s AND r.send_at < :e""",
            c=clinic_id, s=t_start, e=t_end)
        follow_ups = scalar(ctx.conn, "SELECT count(*) FROM follow_up WHERE clinic_id = :c AND closed_at IS NULL",
                            c=clinic_id)
        prompt = timedelta(minutes=int(ctx.policy["noShowPromptMinutes"]))

        out_rows = []
        for a in todays:
            action = "view"
            if a["status"] == "booked":
                action = "record_outcome" if a["starts_at"] + prompt <= ctx.now else "check_in"
            elif a["status"] == "arrived":
                action = "mark_attended"
            elif a["status"] == "no_show":
                action = "view_history"
            elif a["status"] in ("late_cancelled", "cancelled"):
                action = "rebook"
            out_rows.append({"appointment": to_view(a), "action": action})

        return {
            "date": key,
            "clinicName": c.name,
            "clinicShort": c.short_name,
            "providersRostered": len(rostered),
            "bookableSlots": len(live) + unused,
            "booked": len(live),
            "unusedSlots": unused,
            "checkedIn": sum(a["arrived_at"] is not None for a in todays),
            "noShowRate12m": rate,
            "followUps": follow_ups,
            "remindersDueTomorrow": due_tomorrow,
            "capacityAtRisk": {
                "hours": (unused * 20 + estimated * avg_minutes) / 60,
                "unusedSlots": unused,
                "estimatedNoShows": estimated,
                "expectedToAttend": max(0, len(live) - estimated),
            },
            "providers": [{"id": p.id, "code": p.code} for p in providers],
            "rows": out_rows,
        }


# ---------------------------------------------------------------- slots (screens 03, 04, 08)

@router.get("/slots", response_model=SlotsResponse, summary="Bookable start times for a provider, service and day")
def slots(service: str | None = None, provider: str | None = None, date: str | None = None,
          exclude: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    service_id = num(service, "Service")
    provider_id = num(provider, "Provider")
    text_value(date, "Date")
    with unit(user) as ctx:
        svc = ctx.ref.services.get(service_id)
        if svc is None:
            fail(404, "That service does not exist.")
        ctx.require("appointment:read", svc.clinic_id, entity="slots")
        prov = ctx.ref.providers.get(provider_id)
        if prov is None or prov.clinic_id != svc.clinic_id:
            fail(404, "That provider does not exist at this clinic.")
        key = day_key_param(date, ctx.today)
        tz = ctx.ref.clinics[svc.clinic_id].tz
        start, end = day_bounds(key, tz)
        bookings = bookings_between(ctx.conn, [provider_id], start, end)[provider_id]
        leaves = leave_between(ctx.conn, [provider_id], start, end)[provider_id]
        exclude_id = int(exclude) if exclude and exclude.isdigit() else None
        result = slots_for(ctx.ref, provider_id, service_id, key, ctx.now, int(ctx.policy["bookingWindowWeeks"]),
                           bookings, leaves, exclude_id)
        return {"date": key, "durationMinutes": result["duration"], "rostered": result["rostered"],
                "slots": result["slots"]}


# ---------------------------------------------------------------- booking (screens 03 to 05)

def _conflict(ctx: Ctx, action: str, provider_id: int, provider_code: str, start, end, clinic_id: int,
              entity_id: int | None, detail: dict[str, Any]) -> ApiError:
    """The 409 for a time the provider already holds. The audit entry outlives the rollback."""
    clash = row(ctx.conn, f"""
        SELECT starts_at, ends_at FROM appointment
        WHERE provider_id = :p AND status IN {ACTIVE_SQL} AND tstzrange(starts_at, ends_at) && tstzrange(:s, :e)
        ORDER BY starts_at LIMIT 1""", p=provider_id, s=start, e=end)
    ctx.audit(action, "appointment", entity_id, "denied", clinic_id, detail, persist=True)
    conflict = {"providerCode": provider_code,
                "startAt": clock.iso(clash["starts_at"] if clash else start),
                "endAt": clock.iso(clash["ends_at"] if clash else end)}
    return ApiError(409, f"provider {provider_id} already has an appointment in that period", conflict=conflict)


def _overlap(ctx: Ctx, provider_id: int, start, end, exclude_id: int | None = None) -> dict | None:
    return row(ctx.conn, f"""
        SELECT appointment_id FROM appointment
        WHERE provider_id = :p AND status IN {ACTIVE_SQL} AND appointment_id <> :x
          AND tstzrange(starts_at, ends_at) && tstzrange(:s, :e)
        LIMIT 1""", p=provider_id, s=start, e=end, x=exclude_id or 0)


def _is_exclusion(exc: IntegrityError) -> bool:
    return getattr(getattr(exc, "orig", None), "sqlstate", None) == "23P01"


def _simulate_race(ctx: Ctx, provider_id: int, service_id: int, start, end, clinic_id: int) -> None:
    """Demo tools: a second receptionist books the same time a moment earlier, in a transaction
    of their own that commits first, so the request that follows meets a real clash."""
    from ..seed.data import SEEDED_PATIENTS

    with engine().begin() as conn:
        conn.execute(text("UPDATE app_meta SET value = 'false'::jsonb, updated_at = :now WHERE key = 'raceNextBooking'"),
                     {"now": ctx.now})
        rival = row(conn, """SELECT user_id FROM app_user WHERE clinic_id = :c AND role = 'reception' AND active
                             AND user_id <> :me ORDER BY user_id LIMIT 1""", c=clinic_id, me=ctx.user.id)
        rival_id = rival["user_id"] if rival else ctx.user.id
        taken = row(conn, f"""SELECT 1 FROM appointment WHERE provider_id = :p AND status IN {ACTIVE_SQL}
                              AND tstzrange(starts_at, ends_at) && tstzrange(:s, :e)""", p=provider_id, s=start, e=end)
        if taken:
            return
        booked_at = ctx.now - timedelta(seconds=2)
        next_id = scalar(conn, "SELECT last_value FROM appointment_appointment_id_seq") + 1
        patient = 1 + (next_id * 7919) % SEEDED_PATIENTS
        new_id = scalar(conn, """
            INSERT INTO appointment (clinic_id, service_id, provider_id, patient_ref_id, starts_at, ends_at, booked_at,
                                     status, booked_by)
            VALUES (:c, :svc, :p, :patient, :s, :e, :booked_at, 'booked', :by) RETURNING appointment_id""",
            c=clinic_id, svc=service_id, p=provider_id, patient=patient, s=start, e=end, booked_at=booked_at, by=rival_id)
        add_event(conn, new_id, booked_at, rival_id, "Booked", "teal", new_status="booked")
        conn.execute(text("""INSERT INTO audit_event (user_id, action, entity, entity_id, outcome, occurred_at, clinic_id)
                             VALUES (:by, 'appointment:create', 'appointment', :id, 'allowed', :at, :c)"""),
                     {"by": rival_id, "id": str(new_id), "at": booked_at, "c": clinic_id})


def _patient_id(ctx: Ctx, body: BookingIn) -> int | None:
    if body.patientId not in (None, ""):
        try:
            pid = int(float(body.patientId))
        except (TypeError, ValueError):
            return None
        return pid if scalar(ctx.conn, "SELECT 1 FROM patient_ref WHERE patient_ref_id = :id", id=pid) else None
    if isinstance(body.patientCode, str):
        m = re.fullmatch(r"PT-?(\d{1,5})", body.patientCode.strip(), re.IGNORECASE)
        if m:
            return scalar(ctx.conn, "SELECT patient_ref_id FROM patient_ref WHERE display_code = :code",
                          code=f"PT-{int(m.group(1)):05d}")
    return None


@router.post("/appointments", status_code=201, response_model=BookingResult, summary="Book an appointment")
def create_appointment(body: BookingIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("appointment:create", entity="appointment")  # the role first, before reading the request
        service_id = num(body.serviceId, "Service")
        provider_id = num(body.providerId, "Provider")
        ref = ctx.ref
        svc = ref.services.get(service_id)
        prov = ref.providers.get(provider_id)
        if svc is None or prov is None:
            fail(422, "Choose a service and a provider.")
        ctx.require("appointment:create", svc.clinic_id, entity="appointment")
        if prov.clinic_id != svc.clinic_id:
            fail(422, "The provider does not work at this service's clinic.")
        patient_id = _patient_id(ctx, body)
        if patient_id is None:
            fail(422, "Choose an existing patient reference, or add a new one first.", field="patient")
        start = clock.parse_iso(body.startAt)
        if start is None:
            fail(422, "Choose a slot before you confirm.", field="slot")
        tz = ref.clinics[svc.clinic_id].tz
        key = clock.day_key(start, tz)
        leaves = leave_between(ctx.conn, [provider_id], *day_bounds(key, tz))[provider_id]
        problem = slot_problem(ref, provider_id, service_id, start, ctx.now, int(ctx.policy["bookingWindowWeeks"]), leaves)
        if problem:
            fail(422, problem, field="slot")
        end = start + timedelta(minutes=service_minutes(svc, key))

        race = row(ctx.conn, "SELECT value FROM app_meta WHERE key = 'raceNextBooking'")
        if race and race["value"] is True:
            _simulate_race(ctx, provider_id, service_id, start, end, svc.clinic_id)

        detail = {"reason": "double booking", "provider": prov.code}
        if _overlap(ctx, provider_id, start, end):
            raise _conflict(ctx, "appointment:create", provider_id, prov.code, start, end, svc.clinic_id, None, detail)
        try:
            with ctx.conn.begin_nested():
                new_id = scalar(ctx.conn, """
                    INSERT INTO appointment (clinic_id, service_id, provider_id, patient_ref_id, starts_at, ends_at,
                                             booked_at, status, booked_by)
                    VALUES (:c, :svc, :p, :patient, :s, :e, :now, 'booked', :by) RETURNING appointment_id""",
                    c=svc.clinic_id, svc=service_id, p=provider_id, patient=patient_id, s=start, e=end,
                    now=ctx.now, by=user.id)
        except IntegrityError as exc:
            if not _is_exclusion(exc):
                raise
            # Two receptionists pressed Confirm at the same moment: the constraint let one through.
            raise _conflict(ctx, "appointment:create", provider_id, prov.code, start, end, svc.clinic_id, None,
                            detail) from exc
        add_event(ctx.conn, new_id, ctx.now, user.id, "Booked", "teal", new_status="booked")

        hours = int(ctx.policy["reminderHours"])
        if body.queueReminder is not False:
            channel = body.channel if body.channel in ("sms", "email") else ctx.policy["reminderChannel"]
            r = reminders.queue(ctx.conn, new_id, start, channel, hours, ctx.now)
            reminder = {"status": r["status"], "sendAt": r["sendAt"],
                        "reason": f"The appointment is less than {hours} hours away" if r["status"] == "skipped" else None}
        else:
            reminder = {"status": "skipped", "sendAt": None, "reason": "Not requested at booking"}

        if body.followUpId not in (None, ""):
            f = row(ctx.conn, "SELECT follow_up_id, appointment_id FROM follow_up WHERE follow_up_id = :id "
                              "AND closed_at IS NULL AND clinic_id = :c", id=int(float(body.followUpId)), c=svc.clinic_id)
            if f:
                ctx.conn.execute(text("UPDATE follow_up SET closed_at = :now, close_reason = :why, closed_by = :by "
                                      "WHERE follow_up_id = :id"),
                                 {"now": ctx.now, "why": f"Rebooked as #{new_id}", "by": user.id, "id": f["follow_up_id"]})
                add_event(ctx.conn, f["appointment_id"], ctx.now, user.id, "Follow-up closed", "grey", f"Rebooked as #{new_id}")

        ctx.audit("appointment:create", "appointment", new_id, "allowed", svc.clinic_id)
        view = appointment_view(ctx.conn, new_id)
        return {
            "appointment": view,
            "reminder": reminder,
            "location": f"/appointments/{new_id}",
            "writes": [
                {"label": "Appointment saved", "detail": f"appointments #{new_id} · status booked"},
                {"label": "Status history appended",
                 "detail": f"booked · {fmt_day_short(ctx.now, tz)[4:]} {fmt_time(ctx.now, tz)} · {user.name}"},
                {"label": "Audit entry written", "detail": "appointment:create · allowed"},
            ],
        }


def _readable(ctx: Ctx, appointment_id: int, permission: str = "appointment:read") -> dict[str, Any]:
    appt = appointment_or_404(ctx, appointment_id)
    ctx.require(permission, appt["clinic_id"], appt["provider_id"], "appointment", appointment_id)
    return appt


@router.get("/appointments/{appointment_id}", response_model=AppointmentView, summary="One appointment")
def get_appointment(appointment_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        return to_view(_readable(ctx, appointment_id))


@router.get("/appointments/{appointment_id}/history", response_model=list[HistoryItem],
            summary="The appointment's append-only status history, newest first")
def get_history(appointment_id: int, user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        _readable(ctx, appointment_id)
        return history_for(ctx.conn, appointment_id, int(ctx.policy["reminderHours"]))


# ---------------------------------------------------------------- reschedule (screen 08)

@router.post("/appointments/{appointment_id}/reschedule", status_code=201, response_model=AppointmentView,
             summary="Move an appointment to another time or provider")
def reschedule(appointment_id: int, body: RescheduleIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        appt = appointment_or_404(ctx, appointment_id)
        ctx.require("appointment:update", appt["clinic_id"], entity="appointment", entity_id=appointment_id)
        lock_appointment(ctx, appointment_id)
        appt = appointment_or_404(ctx, appointment_id)
        if appt["status"] != "booked" or appt["starts_at"] <= ctx.now:
            fail(422, "Only a booked appointment that has not started can be rescheduled.")
        ref = ctx.ref
        provider_id = num(body.providerId if body.providerId not in (None, "") else appt["provider_id"], "Provider")
        prov = ref.providers.get(provider_id)
        if prov is None or prov.clinic_id != appt["clinic_id"]:
            fail(422, "Choose a provider at the same clinic.")
        start = clock.parse_iso(body.startAt)
        if start is None:
            fail(422, "Choose a slot before you confirm.", field="slot")
        tz = ref.clinics[appt["clinic_id"]].tz
        key = clock.day_key(start, tz)
        leaves = leave_between(ctx.conn, [provider_id], *day_bounds(key, tz))[provider_id]
        problem = slot_problem(ref, provider_id, appt["service_id"], start, ctx.now,
                               int(ctx.policy["bookingWindowWeeks"]), leaves)
        if problem:
            fail(422, problem, field="slot")
        end = start + timedelta(minutes=service_minutes(ref.services[appt["service_id"]], key))
        detail = {"reason": "double booking"}
        if _overlap(ctx, provider_id, start, end, appointment_id):
            raise _conflict(ctx, "appointment:update", provider_id, prov.code, start, end, appt["clinic_id"],
                            appointment_id, detail)

        old_code = ref.providers[appt["provider_id"]].code
        moved_from = f"{fmt_day_short(appt['starts_at'], tz)}, {fmt_range(appt['starts_at'], appt['ends_at'], tz)} · {old_code}"
        try:
            with ctx.conn.begin_nested():
                ctx.conn.execute(text("UPDATE appointment SET provider_id = :p, starts_at = :s, ends_at = :e "
                                      "WHERE appointment_id = :id"),
                                 {"p": provider_id, "s": start, "e": end, "id": appointment_id})
        except IntegrityError as exc:
            if not _is_exclusion(exc):
                raise
            raise _conflict(ctx, "appointment:update", provider_id, prov.code, start, end, appt["clinic_id"],
                            appointment_id, detail) from exc
        moved_to = f"{fmt_day_short(start, tz)}, {fmt_range(start, end, tz)} · {prov.code}"
        add_event(ctx.conn, appointment_id, ctx.now, user.id, "Rescheduled", "teal", f"{moved_from} → {moved_to}")

        old = reminders.current(ctx.conn, appointment_id)
        hours = int(ctx.policy["reminderHours"])
        if old and old["status"] != "skipped":
            reminders.queue(ctx.conn, appointment_id, start, old["channel"], hours, ctx.now)
        elif not old:
            reminders.queue(ctx.conn, appointment_id, start, ctx.policy["reminderChannel"], hours, ctx.now)
        ctx.audit("appointment:update", "appointment", appointment_id, "allowed", appt["clinic_id"],
                  {"change": "rescheduled", "from": moved_from, "to": moved_to})
        return appointment_view(ctx.conn, appointment_id)


# ---------------------------------------------------------------- cancel (screen 09)

def add_follow_up(ctx: Ctx, appointment_id: int, clinic_id: int, reason: str) -> None:
    open_one = row(ctx.conn, "SELECT follow_up_id FROM follow_up WHERE appointment_id = :id AND closed_at IS NULL",
                   id=appointment_id)
    if open_one:
        ctx.conn.execute(text("UPDATE follow_up SET reason = :r WHERE follow_up_id = :id"),
                         {"r": reason, "id": open_one["follow_up_id"]})
    else:
        ctx.conn.execute(text("INSERT INTO follow_up (appointment_id, clinic_id, reason, added_at) "
                              "VALUES (:a, :c, :r, :now)"), {"a": appointment_id, "c": clinic_id, "r": reason, "now": ctx.now})


@router.post("/appointments/{appointment_id}/cancel", response_model=AppointmentView, summary="Cancel an appointment")
def cancel(appointment_id: int, body: CancelIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        appt = appointment_or_404(ctx, appointment_id)
        ctx.require("appointment:update", appt["clinic_id"], entity="appointment", entity_id=appointment_id)
        lock_appointment(ctx, appointment_id)
        appt = appointment_or_404(ctx, appointment_id)
        if appt["status"] not in ("booked", "arrived"):
            fail(422, "This appointment is not open, so it cannot be cancelled.")
        if appt["starts_at"] <= ctx.now:
            fail(422, "This appointment has started. Record the outcome instead.")
        reason = text_value(body.reason, "Reason", max_len=80)
        note = text_value(body.note, "Note", optional=True, max_len=500)
        notice = appt["starts_at"] - ctx.now
        status = "cancelled" if notice >= timedelta(hours=int(ctx.policy["lateCancelHours"])) else "late_cancelled"
        ctx.conn.execute(text("""
            UPDATE appointment SET status = CAST(:st AS appointment_status), status_at = :now, status_by = :by,
                   cancel_reason = :reason, note = COALESCE(:note, note)
            WHERE appointment_id = :id"""),
            {"st": status, "now": ctx.now, "by": user.id, "reason": reason, "note": note or None, "id": appointment_id})
        add_event(ctx.conn, appointment_id, ctx.now, user.id, STATUS_LABEL[status],
                  "grey" if status == "cancelled" else "amber", " · ".join(p for p in (reason, note) if p),
                  old_status=appt["status"], new_status=status, note=note or None)
        reminders.withdraw(ctx.conn, appointment_id, ctx.now)
        if status == "late_cancelled" or truthy(body.addFollowUp):
            add_follow_up(ctx, appointment_id, appt["clinic_id"], status)
        ctx.audit("appointment:update", "appointment", appointment_id, "allowed", appt["clinic_id"],
                  {"change": status, "reason": reason})
        return appointment_view(ctx.conn, appointment_id)


# ---------------------------------------------------------------- check-in and outcomes (screens 02, 11, 21)

@router.post("/appointments/{appointment_id}/check-in", response_model=AppointmentView, summary="Check a patient in")
def check_in(appointment_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        appt = appointment_or_404(ctx, appointment_id)
        ctx.require("attendance:record", appt["clinic_id"], appt["provider_id"], "appointment", appointment_id)
        lock_appointment(ctx, appointment_id)
        appt = appointment_or_404(ctx, appointment_id)
        if appt["status"] != "booked":
            fail(422, f"This appointment is {STATUS_LABEL[appt['status']].lower()}, so it cannot be checked in.")
        tz = ctx.ref.clinics[appt["clinic_id"]].tz
        if clock.day_key(appt["starts_at"], tz) != clock.day_key(ctx.now, tz):
            fail(422, "Check-in opens on the day of the appointment.")
        ctx.conn.execute(text("""UPDATE appointment SET status = 'arrived', arrived_at = :now, status_at = :now,
                                 status_by = :by WHERE appointment_id = :id"""),
                         {"now": ctx.now, "by": user.id, "id": appointment_id})
        add_event(ctx.conn, appointment_id, ctx.now, user.id, "Checked in", "teal", old_status="booked", new_status="arrived")
        ctx.audit("attendance:record", "appointment", appointment_id, "allowed", appt["clinic_id"], {"change": "arrived"})
        return appointment_view(ctx.conn, appointment_id)


OUTCOMES = ("attended", "no_show", "late_cancelled", "cancelled")
OUTCOME_LABEL = {"attended": "Marked attended", "no_show": "No-show recorded", "late_cancelled": "Late cancelled",
                 "cancelled": "Cancelled"}
OUTCOME_TONE = {"attended": "teal", "no_show": "red", "late_cancelled": "amber", "cancelled": "grey"}


@router.post("/appointments/{appointment_id}/outcome", response_model=OutcomeResult,
             summary="Record attended, no-show, late cancellation or cancellation")
def record_outcome(appointment_id: int, body: OutcomeIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        appt = appointment_or_404(ctx, appointment_id)
        ctx.require("attendance:record", appt["clinic_id"], appt["provider_id"], "appointment", appointment_id)
        lock_appointment(ctx, appointment_id)
        appt = appointment_or_404(ctx, appointment_id)
        outcome = text_value(body.outcome, "Outcome", field="outcome")
        if outcome not in OUTCOMES:
            fail(422, "Choose an outcome.", field="outcome")
        note = text_value(body.note, "Note", optional=True, max_len=500)
        override = truthy(body.override)
        before_start = ctx.now < appt["starts_at"]
        if appt["status"] == outcome:
            fail(422, f"{STATUS_LABEL[outcome]} is already recorded for this appointment.")
        if outcome == "attended" and before_start:
            if not override:
                fail(422, "Attended cannot be recorded before the scheduled start without an override and a reason.",
                     field="override")
            if not note:
                fail(422, "Give a reason for the override.", field="note")
        if outcome == "no_show" and before_start:
            fail(422, "A no-show can be recorded once the appointment has started.", field="outcome")
        if user.role == "provider" and outcome != "attended":
            fail(422, "Providers record attended. Reception records the other outcomes.")

        previous = appt["status"]
        try:
            with ctx.conn.begin_nested():
                ctx.conn.execute(text("""
                    UPDATE appointment SET status = CAST(:st AS appointment_status), status_at = :now, status_by = :by,
                           note = COALESCE(:note, note)
                    WHERE appointment_id = :id"""),
                    {"st": outcome, "now": ctx.now, "by": user.id, "note": note or None, "id": appointment_id})
        except IntegrityError as exc:
            if not _is_exclusion(exc):
                raise
            raise ApiError(409, "That time has been booked again since, so this appointment cannot be marked "
                                "attended. Nothing was changed.") from exc
        corrected = previous not in ("booked", "arrived")
        label = f"Outcome corrected to {STATUS_LABEL[outcome].lower()}" if corrected else OUTCOME_LABEL[outcome]
        detail = " · ".join(p for p in ("Override before start" if override else "", note) if p) or None
        add_event(ctx.conn, appointment_id, ctx.now, user.id, label, OUTCOME_TONE[outcome], detail,
                  old_status=previous, new_status=outcome, note=note or None)
        if outcome != "attended":
            reminders.withdraw(ctx.conn, appointment_id, ctx.now)
        if outcome in ("no_show", "late_cancelled"):
            add_follow_up(ctx, appointment_id, appt["clinic_id"], outcome)
        if outcome == "attended":
            ctx.conn.execute(text("""UPDATE follow_up SET closed_at = :now, close_reason = 'Outcome corrected to attended',
                                     closed_by = :by WHERE appointment_id = :id AND closed_at IS NULL"""),
                             {"now": ctx.now, "by": user.id, "id": appointment_id})
        ctx.audit("attendance:record", "appointment", appointment_id, "allowed", appt["clinic_id"],
                  {"from": previous, "to": outcome, "override": override})
        return {"appointment": appointment_view(ctx.conn, appointment_id),
                "history": history_for(ctx.conn, appointment_id, int(ctx.policy["reminderHours"]))}
