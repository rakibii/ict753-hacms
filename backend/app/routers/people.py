"""Reception: patients, follow-ups, the attendance list and the reminder queue (screens 06, 10, 11, 12).

Patients are fictional references (PT-00042) with no personal or clinical details (NFR-7).
"""
from __future__ import annotations

import re
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import text

from .. import clock, kpi, reminders
from ..context import Actor, signed_in, unit
from ..db import row, rows, scalar
from ..errors import fail
from ..schemas import (
    AttendanceView, CloseIn, FollowUpView, Ok, PatientCreated, PatientDetail, PatientSearch, RemindersView, Requeued,
    RequeueIn,
)
from ..views import add_event, appointment_rows, appointment_views, to_view
from .common import day_bounds, text_value

router = APIRouter(tags=["reception"])


def _code(n: int) -> str:
    return f"PT-{n:05d}"


def _next_codes(ctx, clinic_id: int, ids: list[int]) -> dict[int, dict]:
    """Each patient's next open appointment at the clinic."""
    if not ids:
        return {}
    found = appointment_rows(ctx.conn, """patient_ref_id = ANY(:ids) AND clinic_id = :c
                                          AND status IN ('booked', 'arrived') AND ends_at >= :now""",
                             order="patient_ref_id, starts_at, appointment_id", ids=ids, c=clinic_id, now=ctx.now)
    out: dict[int, dict] = {}
    for r in found:
        out.setdefault(r["patient_ref_id"], to_view(r))
    return out


@router.get("/patients", response_model=PatientSearch, summary="Find patient references; with no query, today's patients")
def search_patients(q: str | None = None, clinic: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        clinic_id = ctx.clinic_for(clinic)
        ctx.require("patient:read", clinic_id, entity="patient")
        raw = re.sub(r"\s+", "", (q or "").strip().upper())
        if raw:
            query = raw if raw.isdigit() else (re.sub(r"^PT-?", "PT-", raw) if raw.startswith("PT") else raw)
            like = "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
            ids = [r["patient_ref_id"] for r in rows(ctx.conn, """
                SELECT patient_ref_id FROM patient_ref WHERE display_code LIKE :like ESCAPE '\\'
                ORDER BY patient_ref_id LIMIT 25""", like=like)]
        else:
            tz = ctx.ref.clinics[clinic_id].tz
            start, end = day_bounds(clock.day_key(ctx.now, tz), tz)
            ordered = rows(ctx.conn, """SELECT patient_ref_id FROM appointment WHERE clinic_id = :c
                                        AND starts_at >= :s AND starts_at < :e ORDER BY starts_at, appointment_id""",
                           c=clinic_id, s=start, e=end)
            ids = list(dict.fromkeys(r["patient_ref_id"] for r in ordered))[:12]
        codes = {r["patient_ref_id"]: r["display_code"]
                 for r in rows(ctx.conn, "SELECT patient_ref_id, display_code FROM patient_ref WHERE patient_ref_id = ANY(:ids)",
                               ids=ids)} if ids else {}
        nexts = _next_codes(ctx, clinic_id, ids)
        next_free = (scalar(ctx.conn, "SELECT COALESCE(MAX(patient_ref_id), 0) FROM patient_ref") or 0) + 1
        return {"query": raw, "nextFreeCode": _code(next_free),
                "matches": [{"patientId": i, "patientCode": codes.get(i, _code(i)), "next": nexts.get(i)} for i in ids]}


@router.get("/patients/{patient_id}", response_model=PatientDetail, summary="A patient reference's appointments at a clinic")
def get_patient(patient_id: int, clinic: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        clinic_id = ctx.clinic_for(clinic)
        ctx.require("patient:read", clinic_id, entity="patient", entity_id=patient_id)
        found = row(ctx.conn, "SELECT display_code FROM patient_ref WHERE patient_ref_id = :id", id=patient_id)
        if found is None:
            fail(404, "That patient reference does not exist.")
        upcoming = appointment_rows(ctx.conn, """patient_ref_id = :p AND clinic_id = :c AND status IN ('booked', 'arrived')
                                                 AND ends_at >= :now""", p=patient_id, c=clinic_id, now=ctx.now)
        upcoming_ids = [r["appointment_id"] for r in upcoming] or [0]
        past = appointment_rows(ctx.conn, "patient_ref_id = :p AND clinic_id = :c AND appointment_id <> ALL(:ids)",
                                order="starts_at DESC, appointment_id DESC", limit=10, p=patient_id, c=clinic_id,
                                ids=upcoming_ids)
        return {"patientId": patient_id, "patientCode": found["display_code"],
                "upcoming": [to_view(r) for r in upcoming], "past": [to_view(r) for r in past]}


@router.post("/patients", status_code=201, response_model=PatientCreated, summary="Add a new patient reference")
def create_patient(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("patient:create", user.clinic_id, entity="patient")
        created = row(ctx.conn, """
            INSERT INTO patient_ref (patient_ref_id, display_code, created_at)
            SELECT n, 'PT-' || lpad(n::text, 5, '0'), :now
            FROM (SELECT nextval(pg_get_serial_sequence('patient_ref', 'patient_ref_id')) AS n) s
            RETURNING patient_ref_id, display_code""", now=ctx.now)
        ctx.audit("patient:create", "patient", created["display_code"], "allowed", user.clinic_id)
        return {"patientId": created["patient_ref_id"], "patientCode": created["display_code"]}


# ---------------------------------------------------------------- follow-ups (screen 10)

@router.get("/follow-ups", response_model=list[FollowUpView], summary="Open follow-ups: missed appointments to rebook")
def list_follow_ups(clinic: str | None = None, user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        clinic_id = ctx.clinic_for(clinic)
        ctx.require("followup:manage", clinic_id, entity="follow_up")
        found = rows(ctx.conn, """
            SELECT f.follow_up_id, f.reason::text AS reason, f.added_at, d.*
            FROM follow_up f JOIN v_appointment_detail d ON d.appointment_id = f.appointment_id
            WHERE f.clinic_id = :c AND f.closed_at IS NULL
            ORDER BY f.added_at DESC, f.follow_up_id DESC""", c=clinic_id)
        return [{"id": r["follow_up_id"], "reason": r["reason"], "addedAt": clock.iso(r["added_at"]),
                 "appointment": to_view(r)} for r in found]


@router.post("/follow-ups/{follow_up_id}/close", response_model=Ok, summary="Close a follow-up with a reason")
def close_follow_up(follow_up_id: int, body: CloseIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        f = row(ctx.conn, "SELECT follow_up_id, appointment_id, clinic_id, closed_at FROM follow_up "
                          "WHERE follow_up_id = :id FOR UPDATE", id=follow_up_id)
        if f is None:
            fail(404, "That follow-up does not exist.")
        ctx.require("followup:manage", f["clinic_id"], entity="follow_up", entity_id=follow_up_id)
        if f["closed_at"] is not None:
            fail(422, "This follow-up is already closed.")
        reason = text_value(body.reason, "Reason", max_len=120)
        ctx.conn.execute(text("UPDATE follow_up SET closed_at = :now, close_reason = :r, closed_by = :by "
                              "WHERE follow_up_id = :id"), {"now": ctx.now, "r": reason, "by": user.id, "id": follow_up_id})
        add_event(ctx.conn, f["appointment_id"], ctx.now, user.id, "Follow-up closed", "grey", reason)
        ctx.audit("followup:close", "follow_up", follow_up_id, "allowed", f["clinic_id"], {"reason": reason})
        return {"ok": True}


# ---------------------------------------------------------------- attendance list (screen 11)

@router.get("/attendance", response_model=AttendanceView, summary="Appointments waiting for an outcome, and today's outcomes")
def attendance(clinic: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        clinic_id = ctx.clinic_for(clinic)
        ctx.require("attendance:record", clinic_id, entity="attendance")
        tz = ctx.ref.clinics[clinic_id].tz
        key = clock.day_key(ctx.now, tz)
        start, end = day_bounds(key, tz)
        needs = appointment_views(ctx.conn, "clinic_id = :c AND status IN ('booked', 'arrived') AND starts_at <= :now",
                                  order="starts_at DESC, appointment_id DESC", limit=200, c=clinic_id, now=ctx.now)
        recorded = appointment_views(ctx.conn, """clinic_id = :c AND status_at >= :s AND status_at < :e
                                                  AND status IN ('attended', 'no_show', 'late_cancelled', 'cancelled')""",
                                     order="status_at DESC, appointment_id DESC", limit=30, c=clinic_id, s=start, e=end)
        return {"date": key, "needsOutcome": needs, "recorded": recorded}


# ---------------------------------------------------------------- reminders (screen 12)

def _reminder_clinics(ctx, requested) -> tuple[int | None, list[int]]:
    clinic_id = None if user_is_admin(ctx) and requested in (None, "") else ctx.clinic_for(requested)
    return clinic_id, (list(ctx.ref.clinics) if clinic_id is None else [clinic_id])


def user_is_admin(ctx) -> bool:
    return ctx.user.role == "administrator"


@router.get("/reminders", response_model=RemindersView, summary="The simulated reminder queue around today")
def list_reminders(clinic: str | None = None, state: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        clinic_id, clinics = _reminder_clinics(ctx, clinic)
        ctx.require("reminder:read", clinic_id, entity="reminder")
        reminders.process_due(ctx.conn, ctx.now)
        tz = ctx.tz
        today = clock.day_key(ctx.now, tz)
        where = ["a.clinic_id = ANY(:clinics)", "r.send_at >= :lo", "r.send_at <= :hi"]
        if state != "skipped":
            where.append("r.simulated_state <> 'skipped'")
        if state and state != "all":
            where.append("r.simulated_state = :state")
        found = rows(ctx.conn, f"""
            SELECT r.reminder_id, r.channel, r.send_at, r.simulated_state AS status, a.appointment_id, a.starts_at,
                   p.display_code
            FROM reminder r JOIN appointment a ON a.appointment_id = r.appointment_id
            JOIN patient_ref p ON p.patient_ref_id = a.patient_ref_id
            WHERE {' AND '.join(where)}
            ORDER BY r.send_at DESC, r.reminder_id DESC LIMIT 60""",
            clinics=clinics, lo=ctx.now - timedelta(days=3), hi=ctx.now + timedelta(days=3), state=state)
        since = clock.local_midnight(clock.add_days(today, -14), tz)
        stats = row(ctx.conn, """
            SELECT count(*) FILTER (WHERE r.simulated_state = 'queued') AS queued,
                   count(*) FILTER (WHERE r.simulated_state = 'sent')   AS sent,
                   count(*) FILTER (WHERE r.simulated_state = 'failed') AS failed
            FROM reminder r JOIN appointment a ON a.appointment_id = r.appointment_id
            WHERE a.clinic_id = ANY(:clinics) AND a.starts_at >= :since""", clinics=clinics, since=since)
        return {
            "date": today,
            "stats": {**stats, "coverage": kpi.reminder_coverage(ctx.conn, clinics, today)},
            "rows": [{"id": r["reminder_id"], "patientCode": r["display_code"], "appointmentId": r["appointment_id"],
                      "channel": r["channel"], "sendAt": clock.iso(r["send_at"]), "appointmentAt": clock.iso(r["starts_at"]),
                      "status": r["status"]} for r in found],
        }


@router.post("/reminders/requeue", response_model=Requeued, summary="Queue failed reminders again, an hour from now")
def requeue_failed(body: RequeueIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        clinic_id, clinics = _reminder_clinics(ctx, body.clinic)
        ctx.require("reminder:manage", clinic_id, entity="reminder")
        count = ctx.conn.execute(text("""
            UPDATE reminder r SET simulated_state = 'queued', send_at = :next, attempts = r.attempts + 1, changed_at = :now
            FROM appointment a
            WHERE a.appointment_id = r.appointment_id AND r.simulated_state = 'failed' AND a.clinic_id = ANY(:clinics)
              AND a.status = 'booked' AND a.starts_at - :now >= interval '2 hours'"""),
            {"next": ctx.now + timedelta(hours=1), "now": ctx.now, "clinics": clinics}).rowcount
        ctx.audit("reminder:requeue", "reminder", None, "allowed", clinic_id, {"count": count})
        return {"requeued": count}
