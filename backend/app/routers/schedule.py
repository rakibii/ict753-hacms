"""The calendar, a provider's own sessions, and reference lists (screens 13, 16, 21, 24, 25)."""
from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, Depends

from .. import clock
from ..context import Actor, signed_in, unit
from ..db import rows
from ..errors import fail
from ..reference import bookings_between, leave_between
from ..scheduling import free_intervals, leave_on, pending_duration, roster_day, rostered_minutes, service_minutes, slot_count
from ..schemas import CalendarWeek, ClinicView, PolicySettings, ProviderView, ServiceView, SessionsView
from ..views import appointment_rows, to_view
from .common import day_bounds, day_key_param

router = APIRouter(tags=["schedule"])


# ---------------------------------------------------------------- calendar (screen 13)

@router.get("/calendar", response_model=CalendarWeek, summary="A week of appointments, capacity, walk-in holds and leave")
def calendar(week: str | None = None, provider: str | None = None, clinic: str | None = None,
             user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ref = ctx.ref
        clinic_id = user.clinic_id if user.role == "provider" else ctx.clinic_for(clinic)
        ctx.require("calendar:read", clinic_id, entity="calendar")
        c = ref.clinics[clinic_id]
        tz = c.tz
        week_start = clock.start_of_week(day_key_param(week, clock.day_key(ctx.now, tz), "Week"))
        providers = [p for p in ref.providers_at(clinic_id) if p.active]
        provider_id: int | None = None
        if user.role == "provider":
            provider_id = user.provider_id
        elif provider and provider != "all":
            provider_id = int(provider) if provider.isdigit() else -1
        elif not provider:
            provider_id = providers[0].id if providers else None
        shown = providers if provider_id is None else [p for p in providers if p.id == provider_id]
        ids = [p.id for p in shown]

        start = clock.local_midnight(week_start, tz)
        end = clock.local_midnight(clock.add_days(week_start, 7), tz)
        bookings = bookings_between(ctx.conn, ids, start, end)
        leaves = leave_between(ctx.conn, ids, start, end)
        detail = {r["appointment_id"]: r for r in appointment_rows(
            ctx.conn, "provider_id = ANY(:ids) AND starts_at >= :s AND starts_at < :e", ids=ids or [0], s=start, e=end)}

        days, blocks, reserved, leave = [], [], [], []
        for i in range(7):
            key = clock.add_days(week_start, i)
            weekday = i + 1
            is_open = weekday in c.open_days
            if not is_open and weekday > 5:
                continue
            booked = capacity = 0
            for p in shown:
                todays = [b for b in bookings[p.id] if clock.day_key(b.start, tz) == key]
                minutes = rostered_minutes(ref, p, key, leaves[p.id])
                for b in todays:
                    if b.status in ("cancelled", "late_cancelled"):
                        continue
                    booked += 1
                    a = detail[b.id]
                    blocks.append({"id": b.id, "day": key, "startAt": clock.iso(b.start), "endAt": clock.iso(b.end),
                                   "label": a["service_short"], "patientCode": a["patient_code"], "providerCode": p.code,
                                   "status": b.status})
                # capacity in slots: what is booked plus the 20-minute slots still free
                if minutes > 0:
                    capacity += slot_count(free_intervals(ref, p, key, leaves[p.id], todays))
                for a_min, b_min in leave_on(leaves[p.id], key, tz):
                    leave.append({"day": key, "start": clock.minutes_to_hm(a_min),
                                  "end": clock.minutes_to_hm(min(b_min, 24 * 60 - 1))})
            capacity += booked
            if is_open and c.walk_in_slots > 0:
                reserved.append({"day": key, "start": c.walk_in_start, "end": c.walk_in_end})
            days.append({"date": key, "open": is_open, "booked": booked, "capacity": capacity})

        first = clock.hm_to_minutes(c.opens) // 60
        last = math.ceil(clock.hm_to_minutes(c.closes) / 60)
        return {
            "weekStart": week_start,
            "clinicName": c.name,
            "providerId": provider_id,
            "providers": [{"id": p.id, "code": p.code} for p in providers],
            "days": days,
            "hours": [first + i for i in range(max(1, last - first))],
            "blocks": sorted(blocks, key=lambda b: b["startAt"]),
            "reserved": reserved,
            "leave": leave,
        }


# ---------------------------------------------------------------- provider: my sessions (screen 21)

@router.get("/me/sessions", response_model=SessionsView, summary="The signed-in provider's appointments and free time for a day")
def my_sessions(date: str | None = None, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ctx.require("session:read", entity="session")
        if not user.provider_id or user.provider_id not in ctx.ref.providers:
            fail(422, "This account is not linked to a provider record.")
        ref = ctx.ref
        provider = ref.providers[user.provider_id]
        tz = ref.clinics[provider.clinic_id].tz
        today = clock.day_key(ctx.now, tz)
        key = day_key_param(date, today)
        day = roster_day(ref, provider, key)
        start, end = day_bounds(key, tz)
        bookings = bookings_between(ctx.conn, [provider.id], start, end)[provider.id]
        leaves = leave_between(ctx.conn, [provider.id], start, end)[provider.id]
        appts = appointment_rows(ctx.conn, """provider_id = :p AND starts_at >= :s AND starts_at < :e
                                              AND status NOT IN ('cancelled', 'late_cancelled')""",
                                 p=provider.id, s=start, e=end)
        free = [iv for iv in free_intervals(ref, provider, key, leaves, bookings) if iv[1] - iv[0] >= 20]
        items: list[tuple[str, dict]] = [
            (clock.iso(a["starts_at"]), {"kind": "appointment", "appointment": to_view(a),
                                         "canMarkAttended": a["status"] == "arrived" and a["starts_at"] <= ctx.now})
            for a in appts]
        items += [(clock.iso(clock.from_minutes(key, a, tz)),
                   {"kind": "free", "startAt": clock.iso(clock.from_minutes(key, a, tz)),
                    "endAt": clock.iso(clock.from_minutes(key, b, tz))}) for a, b in free]
        items.sort(key=lambda x: x[0])
        if key == today:
            now_min = (ctx.now - start) / clock.MINUTE
        else:
            now_min = 24 * 60 if key < today else 0
        remaining = [(max(a, now_min), b) for a, b in free if b > max(a, now_min)]
        return {
            "date": key,
            "provider": {"id": provider.id, "code": provider.code, "discipline": provider.discipline},
            "hours": {"start": day.start, "end": day.end} if day else None,
            "stats": {"booked": len(appts), "seen": sum(a["status"] == "attended" for a in appts),
                      "freeSlots": int(sum((b - a) // 20 for a, b in remaining))},
            "rows": [item for _, item in items],
        }


# ---------------------------------------------------------------- reference lists

@router.get("/services", response_model=list[ServiceView], summary="A clinic's services, lengths and who offers them")
def list_services(clinic: str | None = None, user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        clinic_id = ctx.clinic_for(clinic)
        ctx.require("calendar:read", clinic_id, entity="service")
        today = clock.day_key(ctx.now, ctx.ref.clinics[clinic_id].tz)
        out = []
        for s in ctx.ref.services_at(clinic_id):
            pending = pending_duration(s, today)
            out.append({"id": s.id, "clinicId": s.clinic_id, "name": s.name, "shortName": s.short_name,
                        "minutes": service_minutes(s, today),
                        "pending": {"from": pending[0], "minutes": pending[1]} if pending else None,
                        "active": s.active, "providerIds": s.provider_ids,
                        "providerCodes": [ctx.ref.providers[i].code for i in s.provider_ids]})
        return out


def provider_views(ctx, clinic_id: int | None) -> list[dict[str, Any]]:
    accounts = {r["provider_id"]: r["full_name"] for r in rows(
        ctx.conn, "SELECT provider_id, full_name FROM app_user WHERE active AND provider_id IS NOT NULL ORDER BY user_id DESC")}
    out = []
    for p in ctx.ref.providers.values():
        if clinic_id is not None and p.clinic_id != clinic_id:
            continue
        out.append({"id": p.id, "clinicId": p.clinic_id, "code": p.code, "discipline": p.discipline, "active": p.active,
                    "accountName": accounts.get(p.id),
                    "offers": [s.id for s in ctx.ref.services.values() if p.id in s.provider_ids]})
    return out


@router.get("/providers", response_model=list[ProviderView], summary="Providers at a clinic (all clinics for an administrator)")
def list_providers(clinic: str | None = None, user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        clinic_id = None if user.role == "administrator" and clinic in (None, "") else ctx.clinic_for(clinic)
        ctx.require("calendar:read", clinic_id, entity="provider")
        return provider_views(ctx, clinic_id)


@router.get("/clinics", response_model=list[ClinicView], summary="Clinics with their hours and walk-in hold")
def list_clinics(user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        counts = {r["clinic_id"]: r for r in rows(ctx.conn, """
            SELECT c.clinic_id,
                   (SELECT count(*) FROM provider p WHERE p.clinic_id = c.clinic_id AND p.active) AS providers,
                   (SELECT count(*) FROM app_user u WHERE u.clinic_id = c.clinic_id) AS users
            FROM clinic c""")}
        return [clinic_json(c) | {"providerCount": counts[c.id]["providers"], "userCount": counts[c.id]["users"]}
                for c in ctx.ref.clinics.values()]


def clinic_json(c) -> dict[str, Any]:
    return {"id": c.id, "name": c.name, "shortName": c.short_name, "timezone": c.tz_name, "openDays": c.open_days,
            "opens": c.opens, "closes": c.closes, "walkInSlots": c.walk_in_slots, "walkInStart": c.walk_in_start,
            "walkInEnd": c.walk_in_end}


@router.get("/settings", response_model=PolicySettings, summary="Policy settings")
def get_settings_values(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        return ctx.policy
