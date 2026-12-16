"""Clinic manager: services and clinic hours, rosters and leave (screens 14, 15, 16).

Acceptance scenario 2: leave over booked appointments stays pending until every appointment
inside it has a decision (reassign to a free provider, or move to the follow-up list).
Nothing is deleted, and a roster change that would strand booked appointments is refused.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .. import capacity, clock, reminders
from ..context import Actor, Ctx, signed_in, unit
from ..db import row, rows, scalar
from ..errors import ApiError, fail
from ..fmt import fmt_time
from ..reference import bookings_between, leave_between
from ..scheduling import find_overlap, rostered_minutes, service_minutes, slot_problem
from ..schemas import (
    Clinic, ClinicHoursIn, Created, LeaveApplied, LeaveApplyIn, LeaveConflicts, LeaveIn, LeaveResult, Ok, RosterIn,
    RosterView, ServiceIn,
)
from ..views import add_event, appointment_rows, to_view
from .common import HM, day_bounds, day_key_param, num, text_value, truthy
from .desk import add_follow_up
from .schedule import clinic_json, provider_views

router = APIRouter(tags=["manager"])


# ---------------------------------------------------------------- services (screen 16)

@router.patch("/services/{service_id}", response_model=Ok, summary="Rename a service, change who offers it or its length")
def update_service(service_id: int, body: ServiceIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ref = ctx.ref
        service = ref.services.get(service_id)
        if service is None:
            fail(404, "That service does not exist.")
        ctx.require("service:manage", service.clinic_id, entity="service", entity_id=service_id)
        today = clock.day_key(ctx.now, ref.clinics[service.clinic_id].tz)
        changes: dict[str, str] = {}
        if body.name is not None:
            name = text_value(body.name, "Name", max_len=60, field="name")
            clash = scalar(ctx.conn, "SELECT 1 FROM service WHERE clinic_id = :c AND service_id <> :id AND lower(name) = lower(:n)",
                           c=service.clinic_id, id=service_id, n=name)
            if clash:
                fail(422, "Another service at this clinic already has that name.", field="name")
            if name != service.name:
                changes["name"] = f"{service.name} → {name}"
                ctx.conn.execute(text("UPDATE service SET name = :n WHERE service_id = :id"), {"n": name, "id": service_id})
        if body.providerIds is not None:
            try:
                ids = [int(float(x)) for x in body.providerIds]
            except (TypeError, ValueError):
                fail(422, "Choose providers from this clinic.", field="providers")
            if any(ref.providers.get(i) is None or ref.providers[i].clinic_id != service.clinic_id for i in ids):
                fail(422, "Choose providers from this clinic.", field="providers")
            if not ids:
                fail(422, "At least one provider must offer the service.", field="providers")
            ids = list(dict.fromkeys(ids))
            changes["offeredBy"] = ", ".join(ref.providers[i].code for i in ids)
            ctx.conn.execute(text("DELETE FROM provider_service WHERE service_id = :id"), {"id": service_id})
            ctx.conn.execute(text("INSERT INTO provider_service (clinic_id, provider_id, service_id) VALUES (:c, :p, :s)"),
                             [{"c": service.clinic_id, "p": i, "s": service_id} for i in ids])
        if body.active is not None:
            active = truthy(body.active)
            changes["active"] = "true" if active else "false"
            ctx.conn.execute(text("UPDATE service SET active = :a WHERE service_id = :id"), {"a": active, "id": service_id})
        if body.minutes is not None:
            minutes = num(body.minutes, "Length", field="minutes")
            if minutes < 5 or minutes > 240 or minutes % 5:
                fail(422, "Length must be between 5 and 240 minutes, in steps of 5.", field="minutes")
            start = body.effectiveFrom or clock.add_days(today, 1)
            if not clock.is_day_key(start):
                fail(422, "Choose the date the new length applies from.", field="effectiveFrom")
            if start <= today:
                fail(422, "A new length applies to new bookings only, so choose a date after today.", field="effectiveFrom")
            if service_minutes(service, start) != minutes:
                changes["length"] = f"{service_minutes(service, start)} → {minutes} min from {start}"
                ctx.conn.execute(text("DELETE FROM service_duration WHERE service_id = :id AND effective_from >= :f"),
                                 {"id": service_id, "f": start})
                ctx.conn.execute(text("INSERT INTO service_duration (service_id, effective_from, minutes) VALUES (:id, :f, :m)"),
                                 {"id": service_id, "f": start, "m": minutes})
        ctx.audit("service:manage", "service", service_id, "allowed", service.clinic_id, changes)
        return {"ok": True}


@router.post("/services", status_code=201, response_model=Created, summary="Add a service at a clinic")
def create_service(body: ServiceIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        clinic_id = num(body.clinicId if body.clinicId not in (None, "") else user.clinic_id, "Clinic")
        ctx.require("service:manage", clinic_id, entity="service")
        if clinic_id not in ctx.ref.clinics:
            fail(422, "Choose a clinic.")
        name = text_value(body.name, "Name", max_len=60, field="name")
        if scalar(ctx.conn, "SELECT 1 FROM service WHERE clinic_id = :c AND lower(name) = lower(:n)", c=clinic_id, n=name):
            fail(422, "Another service at this clinic already has that name.", field="name")
        minutes = num(body.minutes, "Length", field="minutes")
        if minutes < 5 or minutes > 240 or minutes % 5:
            fail(422, "Length must be between 5 and 240 minutes, in steps of 5.", field="minutes")
        provider_ids = []
        for x in body.providerIds or []:
            try:
                pid = int(float(x))
            except (TypeError, ValueError):
                continue
            if pid in ctx.ref.providers and ctx.ref.providers[pid].clinic_id == clinic_id and pid not in provider_ids:
                provider_ids.append(pid)
        if not provider_ids:
            fail(422, "At least one provider must offer the service.", field="providers")
        short = name if len(name) <= 16 else f"{name[:15]}…"
        new_id = scalar(ctx.conn, "INSERT INTO service (clinic_id, name, short_name, active) VALUES (:c, :n, :s, TRUE) "
                                  "RETURNING service_id", c=clinic_id, n=name, s=short)
        today = clock.day_key(ctx.now, ctx.ref.clinics[clinic_id].tz)
        ctx.conn.execute(text("INSERT INTO service_duration (service_id, effective_from, minutes) VALUES (:id, :f, :m)"),
                         {"id": new_id, "f": today, "m": minutes})
        ctx.conn.execute(text("INSERT INTO provider_service (clinic_id, provider_id, service_id) VALUES (:c, :p, :s)"),
                         [{"c": clinic_id, "p": p, "s": new_id} for p in provider_ids])
        ctx.audit("service:manage", "service", new_id, "allowed", clinic_id, {"change": "created", "name": name,
                                                                             "minutes": minutes})
        return {"id": new_id}


@router.patch("/clinics/{clinic_id}/hours", response_model=Clinic, summary="Change a clinic's open days, hours or walk-in hold")
def update_clinic_hours(clinic_id: int, body: ClinicHoursIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        current = ctx.ref.clinics.get(clinic_id)
        if current is None:
            fail(404, "That clinic does not exist.")
        ctx.require("service:manage", clinic_id, entity="clinic", entity_id=clinic_id)
        nxt = {"openDays": list(current.open_days), "opens": current.opens, "closes": current.closes,
               "walkInSlots": current.walk_in_slots, "walkInStart": current.walk_in_start, "walkInEnd": current.walk_in_end}
        if body.openDays is not None:
            days = []
            for d in body.openDays:
                try:
                    v = int(float(d))
                except (TypeError, ValueError):
                    continue
                if 1 <= v <= 7 and v not in days:
                    days.append(v)
            nxt["openDays"] = sorted(days)
        for key in ("opens", "closes", "walkInStart", "walkInEnd"):
            value = getattr(body, key)
            if value is not None:
                value = text_value(value, key, field=key)
                if not HM.match(value):
                    fail(422, "Use 24-hour times such as 08:00.", field=key)
                nxt[key] = value
        if body.walkInSlots is not None:
            nxt["walkInSlots"] = num(body.walkInSlots, "Walk-in slots", field="walkInSlots")
            if not 0 <= nxt["walkInSlots"] <= 20:
                fail(422, "Walk-in slots must be between 0 and 20.", field="walkInSlots")
        if not nxt["openDays"]:
            fail(422, "Choose at least one open day.", field="openDays")
        m = clock.hm_to_minutes
        if m(nxt["closes"]) <= m(nxt["opens"]):
            fail(422, "Closing time must be after opening time.", field="closes")
        if nxt["walkInSlots"] > 0 and (m(nxt["walkInEnd"]) <= m(nxt["walkInStart"]) or m(nxt["walkInStart"]) < m(nxt["opens"])
                                       or m(nxt["walkInEnd"]) > m(nxt["closes"])):
            fail(422, "The walk-in hold must sit inside opening hours.", field="walkInStart")
        before = {"opens": current.opens, "closes": current.closes, "walkInSlots": current.walk_in_slots,
                  "walkInStart": current.walk_in_start, "walkInEnd": current.walk_in_end}
        detail = {k: f"{before[k]} → {nxt[k]}" for k in before if str(before[k]) != str(nxt[k])}
        if current.open_days != nxt["openDays"]:
            detail["openDays"] = f"{','.join(map(str, current.open_days))} → {','.join(map(str, nxt['openDays']))}"
        # Freeze past capacity first, so the new hours apply from today on.
        capacity.freeze_until(ctx.conn, ctx.ref, clock.day_key(ctx.now, current.tz))
        ctx.conn.execute(text("""
            UPDATE clinic SET open_days = CAST(:days AS smallint[]), opens_at = :opens, closes_at = :closes,
                   walk_in_slots = :slots, walk_in_start = :ws, walk_in_end = :we
            WHERE clinic_id = :id"""), {"days": nxt["openDays"], "opens": nxt["opens"], "closes": nxt["closes"],
                                        "slots": nxt["walkInSlots"], "ws": nxt["walkInStart"], "we": nxt["walkInEnd"],
                                        "id": clinic_id})
        ctx.audit("service:manage", "clinic", clinic_id, "allowed", clinic_id, detail)
        return clinic_json(ctx.refresh_ref().clinics[clinic_id])


# ---------------------------------------------------------------- rosters (screen 14)

def _provider_for_roster(ctx: Ctx, provider_id: int):
    provider = ctx.ref.providers.get(provider_id)
    if provider is None:
        fail(404, "That provider does not exist.")
    ctx.require("roster:manage", provider.clinic_id, entity="provider", entity_id=f"prov {provider_id:02d}")
    return provider


def conflicts_for(ctx: Ctx, provider_id: int, start, end) -> list[dict[str, Any]]:
    """Booked appointments still to come that fall inside the period."""
    return appointment_rows(ctx.conn, """provider_id = :p AND status IN ('booked', 'arrived') AND starts_at >= :now
                                         AND tstzrange(starts_at, ends_at) && tstzrange(:s, :e)""",
                            p=provider_id, now=ctx.now, s=start, e=end)


def leave_json(r: dict[str, Any]) -> dict[str, Any]:
    return {"id": r["leave_id"], "providerId": r["provider_id"], "startAt": clock.iso(r["starts_at"]),
            "endAt": clock.iso(r["ends_at"]), "status": r["status"], "createdAt": clock.iso(r["created_at"]),
            "createdBy": r["created_by"], "appliedAt": clock.iso(r["applied_at"])}


LEAVE_SQL = ("SELECT leave_id, provider_id, starts_at, ends_at, status::text AS status, created_at, created_by, applied_at "
             "FROM provider_leave")


@router.get("/providers/{provider_id}/roster", response_model=RosterView, summary="A provider's weekly pattern and leave")
def get_roster(provider_id: int, week: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        provider = _provider_for_roster(ctx, provider_id)
        ref = ctx.ref
        c = ref.clinics[provider.clinic_id]
        week_start = clock.start_of_week(day_key_param(week, clock.day_key(ctx.now, c.tz), "Week"))
        pattern = ref.rosters.get(provider.id, {})
        leaves = leave_between(ctx.conn, [provider.id], clock.local_midnight(week_start, c.tz),
                               clock.local_midnight(clock.add_days(week_start, 7), c.tz))[provider.id]
        days = []
        for wd in range(1, 8):
            if wd not in c.open_days:
                continue
            key = clock.add_days(week_start, wd - 1)
            d = pattern.get(wd)
            if d:
                days.append({"weekday": wd, "start": d.start, "end": d.end, "breakStart": d.break_start,
                             "breakEnd": d.break_end, "working": True,
                             "slots": rostered_minutes(ref, provider, key, leaves) // 20})
            else:
                days.append({"weekday": wd, "start": "", "end": "", "working": False, "slots": 0})
        leave = []
        for r in rows(ctx.conn, f"{LEAVE_SQL} WHERE provider_id = :p AND ends_at >= :since ORDER BY starts_at",
                      p=provider.id, since=ctx.now - timedelta(days=7)):
            count = len(conflicts_for(ctx, provider.id, r["starts_at"], r["ends_at"])) if r["status"] == "pending" else 0
            leave.append({**leave_json(r), "conflictCount": count})
        view = next(v for v in provider_views(ctx, provider.clinic_id) if v["id"] == provider.id)
        return {"provider": view, "clinicName": c.name,
                "providers": [{"id": p.id, "code": p.code} for p in ref.providers_at(provider.clinic_id)],
                "weekStart": week_start, "days": days, "leave": leave}


@router.put("/providers/{provider_id}/roster", response_model=Ok, summary="Replace a provider's weekly pattern")
def put_roster(provider_id: int, body: RosterIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        provider = _provider_for_roster(ctx, provider_id)
        c = ctx.ref.clinics[provider.clinic_id]
        m = clock.hm_to_minutes
        days: dict[int, dict[str, Any]] = {}
        for d in body.days:
            try:
                wd = int(float(d.weekday))
            except (TypeError, ValueError):
                fail(422, "Each working day needs a weekday.")
            if wd not in c.open_days:
                fail(422, "The clinic is closed on one of those days.", field=f"day-{wd}")
            if not (d.start and d.end and HM.match(d.start) and HM.match(d.end)) or m(d.end) <= m(d.start):
                fail(422, "Each working day needs a start and a later end, such as 08:30 – 17:00.", field=f"day-{wd}")
            if m(d.start) < m(c.opens) or m(d.end) > m(c.closes):
                fail(422, f"Hours must sit inside clinic hours, {c.opens} – {c.closes}.", field=f"day-{wd}")
            day = {"weekday": wd, "start": d.start, "end": d.end, "break_start": None, "break_end": None}
            if d.breakStart and d.breakEnd:
                if (not HM.match(d.breakStart) or not HM.match(d.breakEnd) or m(d.breakEnd) <= m(d.breakStart)
                        or m(d.breakStart) < m(d.start) or m(d.breakEnd) > m(d.end)):
                    fail(422, "A break must sit inside the working hours.", field=f"day-{wd}")
                day["break_start"], day["break_end"] = d.breakStart, d.breakEnd
            days[wd] = day

        # Booked appointments still to come that the new pattern would leave outside working hours.
        outside = []
        for a in appointment_rows(ctx.conn, "provider_id = :p AND status IN ('booked', 'arrived') AND starts_at >= :now",
                                  p=provider.id, now=ctx.now):
            local = a["starts_at"].astimezone(c.tz)
            d = days.get(local.isoweekday())
            s = clock.minutes_of_day(a["starts_at"], c.tz)
            e = clock.minutes_of_day(a["ends_at"], c.tz)
            if (d is None or s < m(d["start"]) or e > m(d["end"])
                    or (d["break_start"] and clock.overlaps(s, e, m(d["break_start"]), m(d["break_end"])))):
                outside.append(a)
        if outside:
            n = len(outside)
            raise ApiError(409, f"{n} booked appointment{'' if n == 1 else 's'} would fall outside the new hours. "
                                "Nothing was changed. Add leave for those times instead, so each appointment gets a decision.",
                           conflicts=[to_view(a) for a in outside[:20]])
        capacity.freeze_until(ctx.conn, ctx.ref, clock.day_key(ctx.now, c.tz))
        ctx.conn.execute(text("DELETE FROM roster_pattern WHERE provider_id = :p"), {"p": provider.id})
        if days:
            ctx.conn.execute(text("""INSERT INTO roster_pattern (provider_id, weekday, starts, ends, break_starts, break_ends)
                                     VALUES (:p, :weekday, :start, :end, :break_start, :break_end)"""),
                             [{"p": provider.id, **d} for d in days.values()])
        ctx.audit("roster:manage", "provider", f"prov {provider.id:02d}", "allowed", provider.clinic_id,
                  {"change": "weekly pattern updated"})
        return {"ok": True}


# ---------------------------------------------------------------- leave (screens 14 and 15)

@router.post("/providers/{provider_id}/leave", status_code=201, response_model=LeaveResult,
             summary="Add leave; it stays pending while booked appointments fall inside it")
def add_leave(provider_id: int, body: LeaveIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        provider = _provider_for_roster(ctx, provider_id)
        start = clock.parse_iso(body.startAt)
        end = clock.parse_iso(body.endAt)
        if start is None:
            fail(422, "Choose when the leave starts.", field="startAt")
        if end is None or end <= start:
            fail(422, "The leave must end after it starts.", field="endAt")
        if end <= ctx.now:
            fail(422, "Leave must end in the future.", field="endAt")
        if scalar(ctx.conn, """SELECT 1 FROM provider_leave WHERE provider_id = :p
                               AND tstzrange(starts_at, ends_at) && tstzrange(:s, :e)""", p=provider.id, s=start, e=end):
            fail(422, "This overlaps leave that is already recorded.", field="startAt")
        conflicts = conflicts_for(ctx, provider.id, start, end)
        status = "pending" if conflicts else "applied"
        created = row(ctx.conn, """
            INSERT INTO provider_leave (provider_id, starts_at, ends_at, status, created_at, created_by, applied_at)
            VALUES (:p, :s, :e, CAST(:st AS leave_status), :now, :by, :applied)
            RETURNING leave_id""", p=provider.id, s=start, e=end, st=status, now=ctx.now, by=user.id,
            applied=None if conflicts else ctx.now)
        leave = row(ctx.conn, f"{LEAVE_SQL} WHERE leave_id = :id", id=created["leave_id"])
        ctx.audit("roster:manage", "leave", created["leave_id"], "allowed", provider.clinic_id,
                  {"change": "leave added", "provider": provider.code, "status": status, "conflicts": len(conflicts)})
        return {"leave": leave_json(leave), "conflicts": [to_view(a) for a in conflicts]}


def reassign_options(ctx: Ctx, appt: dict[str, Any]) -> list[dict[str, Any]]:
    """Other providers at the clinic who offer the service and are free at that time."""
    ref = ctx.ref
    service = ref.services[appt["service_id"]]
    candidates = [p for p in ref.providers.values()
                  if p.id != appt["provider_id"] and p.clinic_id == appt["clinic_id"] and p.active and p.id in service.provider_ids]
    ids = [p.id for p in candidates]
    tz = ref.clinics[appt["clinic_id"]].tz
    start, end = day_bounds(clock.day_key(appt["starts_at"], tz), tz)
    bookings = bookings_between(ctx.conn, ids, start, end)
    leaves = leave_between(ctx.conn, ids, start, end)
    out = []
    for p in candidates:
        if slot_problem(ref, p.id, appt["service_id"], appt["starts_at"], ctx.now, 520, leaves[p.id]):
            continue
        if find_overlap(bookings[p.id], appt["starts_at"], appt["ends_at"]):
            continue
        out.append({"providerId": p.id, "providerCode": p.code})
    return out


def _leave_for(ctx: Ctx, leave_id: int, lock: bool = False):
    leave = row(ctx.conn, f"{LEAVE_SQL} WHERE leave_id = :id" + (" FOR UPDATE" if lock else ""), id=leave_id)
    if leave is None:
        fail(404, "That leave record does not exist.")
    provider = ctx.ref.providers[leave["provider_id"]]
    ctx.require("roster:manage", provider.clinic_id, entity="leave", entity_id=leave_id)
    return leave, provider


@router.get("/leave/{leave_id}/conflicts", response_model=LeaveConflicts,
            summary="Booked appointments inside pending leave, with the providers each could move to")
def get_leave_conflicts(leave_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        leave, provider = _leave_for(ctx, leave_id)
        conflicts = conflicts_for(ctx, provider.id, leave["starts_at"], leave["ends_at"]) if leave["status"] == "pending" else []
        return {"leave": leave_json(leave),
                "provider": {"id": provider.id, "clinicId": provider.clinic_id, "code": provider.code,
                             "discipline": provider.discipline, "active": provider.active, "accountName": None, "offers": []},
                "conflicts": [{"appointment": to_view(a), "options": reassign_options(ctx, a)} for a in conflicts]}


@router.post("/leave/{leave_id}/apply", response_model=LeaveApplied,
             summary="Apply leave once every booked appointment inside it has a decision")
def apply_leave(leave_id: int, body: LeaveApplyIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        leave, provider = _leave_for(ctx, leave_id, lock=True)
        if leave["status"] == "applied":
            fail(422, "This leave has already been applied.")
        decisions = body.decisions or {}
        conflicts = conflicts_for(ctx, provider.id, leave["starts_at"], leave["ends_at"])
        missing = [a["appointment_id"] for a in conflicts if str(a["appointment_id"]) not in decisions]
        if missing:
            fail(422, f"{len(conflicts) - len(missing)} of {len(conflicts)} decided. Every booked appointment inside the "
                      "leave needs a decision before it applies.", missing=missing)
        tz = ctx.ref.clinics[provider.clinic_id].tz
        for appt in conflicts:
            appt_id = appt["appointment_id"]
            decision = decisions[str(appt_id)]
            if decision.get("type") == "reassign":
                try:
                    target_id = int(float(decision.get("providerId")))
                except (TypeError, ValueError):
                    target_id = -1
                target = ctx.ref.providers.get(target_id)
                ok = target is not None and any(o["providerId"] == target.id for o in reassign_options(ctx, appt))
                no_longer_free = ApiError(409, f"{target.code if target else 'That provider'} is no longer free at "
                                               f"{fmt_time(appt['starts_at'], tz)}. Nothing was changed. Choose again.",
                                          appointmentId=appt_id)
                if not ok:
                    raise no_longer_free
                try:
                    with ctx.conn.begin_nested():
                        ctx.conn.execute(text("UPDATE appointment SET provider_id = :p WHERE appointment_id = :id"),
                                         {"p": target.id, "id": appt_id})
                except IntegrityError as exc:
                    raise no_longer_free from exc
                add_event(ctx.conn, appt_id, ctx.now, user.id, "Reassigned", "teal",
                          f"{provider.code} → {target.code} (provider leave)")
                ctx.audit("roster:manage", "appointment", appt_id, "allowed", appt["clinic_id"],
                          {"change": "reassigned", "from": provider.code, "to": target.code})
            else:
                ctx.conn.execute(text("""UPDATE appointment SET status = 'cancelled', status_at = :now, status_by = :by,
                                         cancel_reason = 'Provider leave' WHERE appointment_id = :id"""),
                                 {"now": ctx.now, "by": user.id, "id": appt_id})
                add_event(ctx.conn, appt_id, ctx.now, user.id, "Moved off provider leave", "grey",
                          "To be rescheduled · added to the follow-up list", old_status=appt["status"], new_status="cancelled")
                reminders.withdraw(ctx.conn, appt_id, ctx.now)
                add_follow_up(ctx, appt_id, appt["clinic_id"], "provider_leave")
                ctx.audit("appointment:update", "appointment", appt_id, "allowed", appt["clinic_id"],
                          {"change": "moved off provider leave", "provider": provider.code})
        ctx.conn.execute(text("UPDATE provider_leave SET status = 'applied', applied_at = :now WHERE leave_id = :id"),
                         {"now": ctx.now, "id": leave_id})
        ctx.audit("roster:manage", "leave", leave_id, "allowed", provider.clinic_id,
                  {"change": "leave applied", "provider": provider.code, "decisions": len(conflicts)})
        updated = row(ctx.conn, f"{LEAVE_SQL} WHERE leave_id = :id", id=leave_id)
        return {"leave": leave_json(updated), "applied": len(conflicts)}
