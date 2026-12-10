"""Demonstration tools, on while HACMS_DEMO_TOOLS is true (the default for local runs).

They make the acceptance scenarios quick to show live: a booking that loses a race to another
receptionist's transaction (scenario 1), an attempt on another clinic's appointment (scenario 6),
and a reset to fresh synthetic data. Turn them off with HACMS_DEMO_TOOLS=false.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends
from sqlalchemy import text

from .. import cache
from ..config import get_settings
from ..context import Actor, signed_in, unit
from ..db import engine, row
from ..errors import fail

router = APIRouter(prefix="/demo", tags=["demo"])


def _enabled() -> None:
    if not get_settings().demo_tools:
        fail(404, "not found")


def _race(conn) -> bool:
    found = row(conn, "SELECT value FROM app_meta WHERE key = 'raceNextBooking'")
    return bool(found and found["value"] is True)


@router.get("/state", summary="Whether the next booking will lose a race")
def state(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    _enabled()
    with unit(user) as ctx:
        return {"raceNextBooking": _race(ctx.conn)}


@router.post("/race", summary="Make the next booking lose a race to another receptionist (409)")
def race(body: dict[str, Any] = Body(default={}), user: Actor = Depends(signed_in)) -> dict[str, Any]:
    _enabled()
    on = body.get("on") is not False
    with unit(user) as ctx:
        ctx.conn.execute(text("""INSERT INTO app_meta (key, value, updated_at) VALUES ('raceNextBooking', CAST(:v AS jsonb), :now)
                                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at"""),
                         {"v": "true" if on else "false", "now": ctx.now})
        return {"raceNextBooking": on}


@router.get("/other-clinic-appointment", summary="An upcoming appointment at a clinic other than the user's")
def other_clinic_appointment(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    _enabled()
    with unit(user) as ctx:
        found = row(ctx.conn, """SELECT appointment_id FROM appointment
                                 WHERE clinic_id IS DISTINCT FROM :c AND status = 'booked' AND starts_at > :now
                                 ORDER BY appointment_id LIMIT 1""", c=user.clinic_id, now=ctx.now)
        if found is None:
            fail(404, "No appointment at another clinic was found.")
        return {"id": found["appointment_id"]}


@router.post("/reset", summary="Replace all data with fresh synthetic data around today")
def reset(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    _enabled()
    from ..seed.load import reseed

    with engine().begin() as conn:
        counts = reseed(conn)
    cache.bump()
    return {"ok": True, "counts": counts}
