"""Management analytics and capacity planning (screens 17 to 20; acceptance scenarios 4 and 5)."""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import PlainTextResponse

from .. import cache, capacity, clock
from ..context import Actor, Ctx, signed_in, unit
from ..db import row, rows
from ..errors import fail
from ..fmt import describe_assumptions
from ..kpi import (
    LEAD_BANDS, LEAD_KEYS, WEEKDAY_NAMES, collect, kpi_values, no_show_by_lead, no_show_by_month, no_show_by_weekday,
    period_range,
)
from ..scenario import baseline_stats, run_model
from ..schemas import BreakdownResponse, KpiResponse, ScenarioBaseline, ScenarioIn, ScenarioRun
from ..util import js_round
from .common import csv_text, number, to_fixed, truthy

router = APIRouter(tags=["analytics"])


def _parse_clinics(ctx: Ctx, raw: str | None) -> list[int]:
    ids = []
    for part in (raw or "").split(","):
        try:
            v = int(part)
        except ValueError:
            continue
        if v in ctx.ref.clinics and v not in ids:
            ids.append(v)
    return sorted(ids) if ids else sorted(ctx.ref.clinics)


def _today(ctx: Ctx) -> str:
    return clock.day_key(ctx.now, ctx.tz)


@dataclass(frozen=True)
class KpiFilter:
    """What GET /kpis and its CSV are filtered by (FR-9)."""
    clinics: tuple[int, ...]
    service: str = "all"
    period: str = "12m"
    provider: int | None = None
    weekday: int | None = None
    lead: str = "all"


def _parse_filter(ctx: Ctx, clinics: str | None, service: str | None, period: str | None, provider: str | None,
                  weekday: str | None, lead: str | None) -> KpiFilter:
    ids = _parse_clinics(ctx, clinics)

    def whole(raw: str | None) -> int | None:
        if raw in (None, "", "all"):
            return None
        return int(raw) if raw.isascii() and raw.isdigit() else -1

    provider_id, day = whole(provider), whole(weekday)
    if provider_id is not None and (provider_id not in ctx.ref.providers or ctx.ref.providers[provider_id].clinic_id not in ids):
        fail(422, "Choose a provider at one of the selected clinics.", field="provider")
    if day is not None and not 1 <= day <= 7:
        fail(422, "Choose a weekday from 1 (Monday) to 7 (Sunday).", field="weekday")
    lead = lead or "all"
    if lead != "all" and lead not in LEAD_KEYS:
        fail(422, f"Choose a lead time: {', '.join(LEAD_KEYS)}.", field="lead")
    return KpiFilter(tuple(ids), service or "all", period or "12m", provider_id, day, lead)


ProviderParam = Annotated[str | None, Query(description="A provider's id, at one of the selected clinics")]
WeekdayParam = Annotated[str | None, Query(description="1 (Monday) to 7 (Sunday)")]
LeadParam = Annotated[str | None, Query(description="Days from booking to appointment: 0-2, 3-7, 8-14, 15-28 or 29-plus")]


def _kpis(ctx: Ctx, f: KpiFilter) -> dict[str, Any]:
    today = _today(ctx)
    clinics = list(f.clinics)

    def compute() -> dict[str, Any]:
        start, end, label = period_range(today, f.period)
        data = collect(ctx.conn, clinics, f.service, start, end, f.provider, f.weekday, f.lead)
        per_clinic = []
        for cid in clinics:
            c = ctx.ref.clinics[cid]
            recs = [r for r in data.records if r.c == cid]
            avail = [a for a in data.avail if a[0] == cid]
            per_clinic.append({"clinicId": cid, "name": c.name, "shortName": c.short_name, "kpi": kpi_values(recs, avail)})
        return {"periodLabel": label, "from": start, "to": end, "clinics": clinics, "service": f.service,
                "provider": f.provider, "weekday": f.weekday, "lead": f.lead,
                "providers": [{"id": p.id, "clinicId": cid, "code": p.code}
                              for cid in clinics for p in ctx.ref.providers_at(cid)],
                "totals": kpi_values(data.records, data.avail), "perClinic": per_clinic,
                "byWeekday": no_show_by_weekday(data.records), "byMonth": no_show_by_month(data.records, clinics)}

    capacity.freeze_until(ctx.conn, ctx.ref, today)
    return cache.cached(("kpis", f, today), compute)


@router.get("/kpis", response_model=KpiResponse, response_model_by_alias=True,
            summary="No-show, utilisation and booking measures by clinic, service, provider, weekday, lead time and period")
def get_kpis(clinics: str | None = None, service: str | None = None, period: str | None = None,
             provider: ProviderParam = None, weekday: WeekdayParam = None, lead: LeadParam = None,
             user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ctx.require("analytics:read", entity="kpis", entity_id=clinics or "all")
        return _kpis(ctx, _parse_filter(ctx, clinics, service, period, provider, weekday, lead))


@router.get("/kpis/breakdown", response_model=BreakdownResponse, summary="Measures by provider and by booking lead time for one clinic")
def get_breakdown(clinic: str | None = None, service: str | None = None, period: str | None = None,
                  user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ctx.require("analytics:read", entity="kpis", entity_id=clinic or "own")
        try:
            clinic_id = int(clinic or user.clinic_id or 1)
        except ValueError:
            clinic_id = -1
        c = ctx.ref.clinics.get(clinic_id)
        if c is None:
            fail(404, "That clinic does not exist.")
        service = service or "all"
        today = _today(ctx)
        capacity.freeze_until(ctx.conn, ctx.ref, today)
        start, end, label = period_range(today, period or "12m")

        def compute() -> dict[str, Any]:
            data = collect(ctx.conn, [clinic_id], service, start, end)
            totals = kpi_values(data.records, data.avail)
            by_provider = []
            for p in ctx.ref.providers_at(clinic_id):
                k = kpi_values([r for r in data.records if r.p == p.id], [a for a in data.avail if a[1] == p.id])
                if k["eligible"] > 0:
                    by_provider.append({"providerId": p.id, "code": p.code, "appointments": k["eligible"],
                                        "noShowRate": k["noShowRate"], "utilisation": k["utilisation"],
                                        "unusedHours": k["unusedHours"]})
            return {"periodLabel": label, "from": start, "to": end, "clinicId": clinic_id, "clinicName": c.name,
                    "service": service, "totals": {**totals, "appointments": totals["eligible"]},
                    "byProvider": by_provider, "byLead": no_show_by_lead(data.records)}

        return cache.cached(("breakdown", clinic_id, service, start, end), compute)


@router.get("/kpis/export.csv", response_class=PlainTextResponse, summary="The KPI table as CSV, with the same filters")
def export_kpis(clinics: str | None = None, service: str | None = None, period: str | None = None,
                provider: ProviderParam = None, weekday: WeekdayParam = None, lead: LeadParam = None,
                user: Actor = Depends(signed_in)) -> PlainTextResponse:
    with unit(user) as ctx:
        ctx.require("analytics:read", entity="kpis", entity_id="export")
        f = _parse_filter(ctx, clinics, service, period, provider, weekday, lead)
        k = _kpis(ctx, f)
        filters = " · ".join([f"service: {f.service}",
                              f"provider: {ctx.ref.providers[f.provider].code if f.provider else 'all'}",
                              f"weekday: {WEEKDAY_NAMES[f.weekday] if f.weekday else 'all'}",
                              f"lead time: {LEAD_BANDS[LEAD_KEYS[f.lead]][0] if f.lead != 'all' else 'all'}"])

        def pct(v: float) -> str:
            return to_fixed(v * 100, 2)

        def line(name: str, v: dict[str, Any]) -> list[Any]:
            return [name, v["eligible"], pct(v["noShowRate"]), pct(v["utilisation"]), js_round(v["unusedHours"]),
                    pct(v["cancellationRate"]), to_fixed(v["medianLeadDays"], 1), to_fixed(v["averageDelayMinutes"], 1)]

        table = [[f"# HACMS KPI export · {k['periodLabel']} ({k['from']} to {k['to']}, end exclusive) · {filters} "
                  "· synthetic data"],
                 ["clinic", "eligible_appointments", "no_show_rate_pct", "utilisation_pct", "unused_hours",
                  "cancellation_rate_pct", "median_lead_days", "average_delay_minutes"],
                 *[line(c["name"], c["kpi"]) for c in k["perClinic"]],
                 line("All selected clinics", k["totals"])]
        ctx.audit("analytics:export", "kpis", ",".join(map(str, f.clinics)), "allowed", None)
        return PlainTextResponse(csv_text(table), media_type="text/csv; charset=utf-8")


# ---------------------------------------------------------------- scenarios (screens 19 and 20)

def _baseline(ctx: Ctx):
    today = _today(ctx)
    capacity.freeze_until(ctx.conn, ctx.ref, today)
    clinics = sorted(ctx.ref.clinics)
    return baseline_stats(ctx.conn, today, [ctx.ref.clinics[c].walk_in_slots for c in clinics], clinics, ctx.tz)


def _run_json(r: dict[str, Any]) -> dict[str, Any]:
    return {"id": r["scenario_id"], "number": r["scenario_id"], "createdAt": clock.iso(r["created_at"]),
            "createdBy": r["created_by"], "createdByName": r["by_name"] or "Unknown user",
            "assumptions": r["assumptions"], "baselineAssumptions": r["baseline_assumptions"], "baseline": r["baseline"],
            "result": r["result"], "baselinePeriod": r["baseline_period"], "data": r["data_source"]}


RUN_SQL = ("SELECT s.*, u.full_name AS by_name FROM scenario_run s LEFT JOIN app_user u ON u.user_id = s.created_by")


@router.get("/scenarios/baseline", response_model=ScenarioBaseline, summary="The baseline the scenarios are compared with")
def get_baseline(user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ctx.require("scenario:run", entity="scenario")
        b = _baseline(ctx)
        return {"assumptions": b.assumptions, "metrics": b.metrics, "periodLabel": b.period_label}


@router.post("/scenarios", status_code=201, response_model=ScenarioRun,
             summary="Run a what-if scenario and store it with its assumptions (an estimate)")
def run_scenario(body: ScenarioIn, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user, writes=True) as ctx:
        ctx.require("scenario:run", entity="scenario")
        coverage = number(body.reminderCoverage, "Reminder coverage")
        review = number(body.reviewMinutes, "Review length")
        walk_in = number(body.walkInSlots, "Walk-in slots")
        if coverage < 0 or coverage > 1:
            fail(422, "Reminder coverage must be between 0% and 100%.")
        if review < 10 or review > 30 or review % 5:
            fail(422, "Review length must be 10 to 30 minutes, in steps of 5.")
        if walk_in < 0 or walk_in > 10 or walk_in != int(walk_in):
            fail(422, "Walk-in slots must be between 0 and 10 a day.")
        b = _baseline(ctx)
        assumptions = {"reminderCoverage": js_round(coverage * 100) / 100, "reviewMinutes": int(review),
                       "walkInSlots": int(walk_in), "overbooking": truthy(body.overbooking)}
        result = run_model(b, assumptions)
        created = row(ctx.conn, """
            INSERT INTO scenario_run (created_at, created_by, assumptions, baseline_assumptions, baseline, result,
                                      baseline_period, data_source)
            VALUES (:now, :by, CAST(:a AS jsonb), CAST(:ba AS jsonb), CAST(:base AS jsonb), CAST(:r AS jsonb), :period,
                    'Synthetic, fixed random seed')
            RETURNING scenario_id""", now=ctx.now, by=user.id, a=json.dumps(assumptions), ba=json.dumps(b.assumptions),
            base=json.dumps(b.metrics), r=json.dumps(result), period=b.period_label)
        ctx.audit("scenario:run", "scenario", f"#{created['scenario_id']}", "allowed", None,
                  {"assumptions": describe_assumptions(assumptions, b.assumptions)})
        return _run_json(row(ctx.conn, f"{RUN_SQL} WHERE s.scenario_id = :id", id=created["scenario_id"]))


@router.get("/scenarios", response_model=list[ScenarioRun], summary="Saved scenario runs, newest first")
def list_scenarios(user: Actor = Depends(signed_in)) -> list[dict[str, Any]]:
    with unit(user) as ctx:
        ctx.require("scenario:run", entity="scenario")
        return [_run_json(r) for r in rows(ctx.conn, f"{RUN_SQL} ORDER BY s.scenario_id DESC")]


def _run_or_404(ctx: Ctx, scenario_id: int) -> dict[str, Any]:
    found = row(ctx.conn, f"{RUN_SQL} WHERE s.scenario_id = :id", id=scenario_id)
    if found is None:
        fail(404, "That scenario run does not exist.")
    return found


@router.get("/scenarios/{scenario_id}", response_model=ScenarioRun, summary="One saved scenario run")
def get_scenario(scenario_id: int, user: Actor = Depends(signed_in)) -> dict[str, Any]:
    with unit(user) as ctx:
        ctx.require("scenario:run", entity="scenario", entity_id=scenario_id)
        return _run_json(_run_or_404(ctx, scenario_id))


@router.get("/scenarios/{scenario_id}/export.csv", response_class=PlainTextResponse, summary="A scenario run as CSV")
def export_scenario(scenario_id: int, user: Actor = Depends(signed_in)) -> PlainTextResponse:
    with unit(user) as ctx:
        ctx.require("scenario:run", entity="scenario", entity_id=scenario_id)
        run = _run_json(_run_or_404(ctx, scenario_id))
        base, res, ba, a = run["baseline"], run["result"], run["baselineAssumptions"], run["assumptions"]

        def measure(key: str, scale: float = 1, digits: int = 1) -> list[str]:
            return [to_fixed(base[key] * scale, digits), to_fixed(res[key] * scale, digits)]

        table = [[f"# HACMS scenario run #{run['number']} · {run['createdAt']} · ESTIMATE, not a measured outcome "
                  f"· baseline {run['baselinePeriod']}"],
                 ["assumption", "baseline", "scenario"],
                 ["reminder_coverage_pct", js_round(ba["reminderCoverage"] * 100), js_round(a["reminderCoverage"] * 100)],
                 ["review_minutes", ba["reviewMinutes"], a["reviewMinutes"]],
                 ["walk_in_slots_per_day", ba["walkInSlots"], a["walkInSlots"]],
                 ["simulated_overbooking", "off", "on" if a["overbooking"] else "off"],
                 [],
                 ["measure", "baseline", "scenario"],
                 ["no_show_rate_pct", *measure("noShowRate", 100)],
                 ["utilisation_pct", *measure("utilisation", 100)],
                 ["unused_hours", *measure("unusedHours", 1, 0)],
                 ["unserved_requests_14_days", *measure("unservedRequests", 1, 0)],
                 ["mean_wait_minutes", *measure("meanWaitMinutes", 1, 1)]]
        return PlainTextResponse(csv_text(table), media_type="text/csv; charset=utf-8")
