/**
 * Mock API: clinic manager workflows — services and clinic hours, rosters and
 * leave (acceptance scenario 2), analytics (scenario 4) and capacity planning
 * (scenario 5).
 */
import type { BreakdownResponse, KpiResponse, LeaveConflicts, LeaveDecision, LeaveResult, RosterDay, RosterView, ScenarioAssumptions, ScenarioRun } from "../types";
import { LEAD_BANDS, WEEKDAY_NAMES, fmtTime } from "../format";
import { HOUR, addDaysKey, dayKey, hmToMinutes, minutesOfDay, overlaps, startOfWeekKey } from "../time";
import { HttpError, addEvent, addFollowUp, audit, bool, fail, num, requirePerm, str, withdrawReminder, type Ctx, type Handler } from "./core";
import { clinicOf, findOverlap, invalidate, memo, providerOf, rosteredMinutes, serviceMinutes, serviceOf, slotProblem, toView } from "./domain";
import { collect, kpiValues, noShowByLead, noShowByMonth, noShowByWeekday, periodRange } from "./kpi";
import { baselineStats, describeAssumptions, runModel } from "./scenario";

const todayKey = (ctx: Ctx) => dayKey(new Date(ctx.nowMs));
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/* ------------------------------------------------------------------ services and clinic hours */

const updateService: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const service = db.services.find((s) => s.id === Number(p.id));
  if (!service) fail(404, "That service does not exist.");
  requirePerm(ctx, "service:manage", { clinicId: service.clinicId }, "service", service.id);
  const b = req.body;
  const changes: Record<string, string> = {};
  if (b.name != null) {
    const name = str(b.name, "Name", { max: 60 });
    if (db.services.some((s) => s.clinicId === service.clinicId && s.id !== service.id && s.name.toLowerCase() === name.toLowerCase()))
      fail(422, "Another service at this clinic already has that name.", { field: "name" });
    if (name !== service.name) changes.name = `${service.name} → ${name}`;
    service.name = name;
  }
  if (b.providerIds != null) {
    const ids = (b.providerIds as unknown[]).map(Number);
    if (ids.some((id) => providerOf(db, id)?.clinicId !== service.clinicId)) fail(422, "Choose providers from this clinic.", { field: "providers" });
    if (!ids.length) fail(422, "At least one provider must offer the service.", { field: "providers" });
    changes.offeredBy = ids.map((id) => providerOf(db, id).code).join(", ");
    service.providerIds = ids;
  }
  if (b.active != null) {
    service.active = bool(b.active);
    changes.active = String(service.active);
  }
  if (b.minutes != null) {
    const minutes = num(b.minutes, "Length");
    if (minutes < 5 || minutes > 240 || minutes % 5) fail(422, "Length must be between 5 and 240 minutes, in steps of 5.", { field: "minutes" });
    const from = str(b.effectiveFrom ?? addDaysKey(todayKey(ctx), 1), "Applies from");
    if (from <= todayKey(ctx)) fail(422, "A new length applies to new bookings only, so choose a date after today.", { field: "effectiveFrom" });
    if (serviceMinutes(service, from) !== minutes) {
      changes.length = `${serviceMinutes(service, from)} → ${minutes} min from ${from}`;
      service.durations = [...service.durations.filter((d) => d.from < from), { from, minutes }];
    }
  }
  audit(ctx, { action: "service:manage", entity: "service", entityId: String(service.id), outcome: "allowed", clinicId: service.clinicId, detail: changes });
  return { ok: true };
};

const createService: Handler = (ctx, _p, req) => {
  const db = ctx.db;
  const clinicId = num(req.body.clinicId ?? ctx.user.clinicId, "Clinic");
  requirePerm(ctx, "service:manage", { clinicId }, "service", null);
  const name = str(req.body.name, "Name", { max: 60 });
  if (db.services.some((s) => s.clinicId === clinicId && s.name.toLowerCase() === name.toLowerCase()))
    fail(422, "Another service at this clinic already has that name.", { field: "name" });
  const minutes = num(req.body.minutes, "Length");
  if (minutes < 5 || minutes > 240 || minutes % 5) fail(422, "Length must be between 5 and 240 minutes, in steps of 5.", { field: "minutes" });
  const providerIds = ((req.body.providerIds as unknown[]) ?? []).map(Number).filter((id) => providerOf(db, id)?.clinicId === clinicId);
  if (!providerIds.length) fail(422, "At least one provider must offer the service.", { field: "providers" });
  const service = {
    id: ++db.seq.service,
    clinicId,
    name,
    shortName: name.length > 16 ? `${name.slice(0, 15)}…` : name,
    durations: [{ from: todayKey(ctx), minutes }],
    active: true,
    providerIds,
  };
  db.services.push(service);
  audit(ctx, { action: "service:manage", entity: "service", entityId: String(service.id), outcome: "allowed", clinicId, detail: { change: "created", name, minutes } });
  return { __status: 201, body: { id: service.id } };
};

const updateClinicHours: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const clinic = db.clinics.find((c) => c.id === Number(p.id));
  if (!clinic) fail(404, "That clinic does not exist.");
  requirePerm(ctx, "service:manage", { clinicId: clinic.id }, "clinic", clinic.id);
  const b = req.body;
  const next = { ...clinic };
  if (Array.isArray(b.openDays))
    next.openDays = (b.openDays as unknown[])
      .map(Number)
      .filter((d) => d >= 1 && d <= 7)
      .sort();
  for (const key of ["opens", "closes", "walkInStart", "walkInEnd"] as const) {
    if (b[key] != null) {
      const v = str(b[key], key);
      if (!HM.test(v)) fail(422, "Use 24-hour times such as 08:00.", { field: key });
      next[key] = v;
    }
  }
  if (b.walkInSlots != null) {
    next.walkInSlots = num(b.walkInSlots, "Walk-in slots");
    if (next.walkInSlots < 0 || next.walkInSlots > 20) fail(422, "Walk-in slots must be between 0 and 20.", { field: "walkInSlots" });
  }
  if (!next.openDays.length) fail(422, "Choose at least one open day.", { field: "openDays" });
  if (hmToMinutes(next.closes) <= hmToMinutes(next.opens)) fail(422, "Closing time must be after opening time.", { field: "closes" });
  if (
    next.walkInSlots > 0 &&
    (hmToMinutes(next.walkInEnd) <= hmToMinutes(next.walkInStart) ||
      hmToMinutes(next.walkInStart) < hmToMinutes(next.opens) ||
      hmToMinutes(next.walkInEnd) > hmToMinutes(next.closes))
  ) {
    fail(422, "The walk-in hold must sit inside opening hours.", { field: "walkInStart" });
  }
  const detail: Record<string, string> = {};
  for (const k of ["opens", "closes", "walkInSlots", "walkInStart", "walkInEnd"] as const) if (String(clinic[k]) !== String(next[k])) detail[k] = `${clinic[k]} → ${next[k]}`;
  if (clinic.openDays.join() !== next.openDays.join()) detail.openDays = `${clinic.openDays.join(",")} → ${next.openDays.join(",")}`;
  Object.assign(clinic, next);
  audit(ctx, { action: "service:manage", entity: "clinic", entityId: String(clinic.id), outcome: "allowed", clinicId: clinic.id, detail });
  return clinic;
};

/* ------------------------------------------------------------------ rosters and leave */

function providerForRoster(ctx: Ctx, id: string) {
  const provider = ctx.db.providers.find((x) => x.id === Number(id));
  if (!provider) fail(404, "That provider does not exist.");
  requirePerm(ctx, "roster:manage", { clinicId: provider.clinicId }, "provider", `prov ${String(provider.id).padStart(2, "0")}`);
  return provider;
}

function conflictsFor(ctx: Ctx, providerId: number, startMs: number, endMs: number) {
  return ctx.db.appointments
    .filter(
      (a) =>
        a.providerId === providerId &&
        (a.status === "booked" || a.status === "arrived") &&
        new Date(a.startAt).getTime() >= ctx.nowMs &&
        overlaps(startMs, endMs, new Date(a.startAt).getTime(), new Date(a.endAt).getTime()),
    )
    .sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
}

const getRoster: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const provider = providerForRoster(ctx, p.id);
  const clinic = clinicOf(db, provider.clinicId);
  const weekStart = startOfWeekKey(req.query.get("week") || todayKey(ctx));
  const roster = db.rosters.find((r) => r.providerId === provider.id);
  const days: RosterView["days"] = [];
  for (let wd = 1; wd <= 7; wd += 1) {
    if (!clinic.openDays.includes(wd)) continue;
    const key = addDaysKey(weekStart, wd - 1);
    const d = roster?.days.find((x) => x.weekday === wd);
    days.push(d ? { ...d, working: true, slots: Math.floor(rosteredMinutes(db, provider, key) / 20) } : { weekday: wd, start: "", end: "", working: false, slots: 0 });
  }
  const view: RosterView = {
    provider: {
      ...provider,
      accountName: db.users.find((u) => u.providerId === provider.id && u.active)?.name ?? null,
      offers: db.services.filter((s) => s.providerIds.includes(provider.id)).map((s) => s.id),
    },
    clinicName: clinic.name,
    providers: db.providers.filter((x) => x.clinicId === provider.clinicId).map((x) => ({ id: x.id, code: x.code })),
    weekStart,
    days,
    leave: db.leave
      .filter((l) => l.providerId === provider.id && new Date(l.endAt).getTime() >= ctx.nowMs - 7 * 24 * HOUR)
      .sort((a, b) => (a.startAt < b.startAt ? -1 : 1))
      .map((l) => ({ ...l, conflictCount: l.status === "pending" ? conflictsFor(ctx, provider.id, new Date(l.startAt).getTime(), new Date(l.endAt).getTime()).length : 0 })),
  };
  return view;
};

const putRoster: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const provider = providerForRoster(ctx, p.id);
  const clinic = clinicOf(db, provider.clinicId);
  const incoming = (req.body.days as RosterDay[] | undefined) ?? [];
  const days: RosterDay[] = [];
  for (const d of incoming) {
    const wd = Number(d.weekday);
    if (!clinic.openDays.includes(wd)) fail(422, "The clinic is closed on one of those days.", { field: `day-${wd}` });
    if (!HM.test(d.start) || !HM.test(d.end) || hmToMinutes(d.end) <= hmToMinutes(d.start))
      fail(422, "Each working day needs a start and a later end, such as 08:30 – 17:00.", { field: `day-${wd}` });
    if (hmToMinutes(d.start) < hmToMinutes(clinic.opens) || hmToMinutes(d.end) > hmToMinutes(clinic.closes))
      fail(422, `Hours must sit inside clinic hours, ${clinic.opens} – ${clinic.closes}.`, { field: `day-${wd}` });
    const day: RosterDay = { weekday: wd, start: d.start, end: d.end };
    if (d.breakStart && d.breakEnd) {
      if (
        !HM.test(d.breakStart) ||
        !HM.test(d.breakEnd) ||
        hmToMinutes(d.breakEnd) <= hmToMinutes(d.breakStart) ||
        hmToMinutes(d.breakStart) < hmToMinutes(d.start) ||
        hmToMinutes(d.breakEnd) > hmToMinutes(d.end)
      ) {
        fail(422, "A break must sit inside the working hours.", { field: `day-${wd}` });
      }
      day.breakStart = d.breakStart;
      day.breakEnd = d.breakEnd;
    }
    days.push(day);
  }
  // Future appointments that the new pattern would leave outside working hours.
  const outside = db.appointments.filter((a) => {
    if (a.providerId !== provider.id || !(a.status === "booked" || a.status === "arrived") || new Date(a.startAt).getTime() < ctx.nowMs) return false;
    const start = new Date(a.startAt);
    const wd = start.getDay() === 0 ? 7 : start.getDay();
    const d = days.find((x) => x.weekday === wd);
    if (!d) return true;
    const s = minutesOfDay(start);
    const e = minutesOfDay(new Date(a.endAt));
    if (s < hmToMinutes(d.start) || e > hmToMinutes(d.end)) return true;
    return Boolean(d.breakStart && d.breakEnd && overlaps(s, e, hmToMinutes(d.breakStart), hmToMinutes(d.breakEnd)));
  });
  if (outside.length) {
    throw new HttpError(409, {
      detail: `${outside.length} booked appointment${outside.length === 1 ? "" : "s"} would fall outside the new hours. Nothing was changed. Add leave for those times instead, so each appointment gets a decision.`,
      conflicts: outside.slice(0, 20).map((a) => toView(db, a)),
    });
  }
  const roster = db.rosters.find((r) => r.providerId === provider.id);
  if (roster) roster.days = days;
  else db.rosters.push({ providerId: provider.id, days });
  audit(ctx, {
    action: "roster:manage",
    entity: "provider",
    entityId: `prov ${String(provider.id).padStart(2, "0")}`,
    outcome: "allowed",
    clinicId: provider.clinicId,
    detail: { change: "weekly pattern updated" },
  });
  return { ok: true };
};

const addLeave: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const provider = providerForRoster(ctx, p.id);
  const start = new Date(str(req.body.startAt, "From"));
  const end = new Date(str(req.body.endAt, "To"));
  if (Number.isNaN(start.getTime())) fail(422, "Choose when the leave starts.", { field: "startAt" });
  if (Number.isNaN(end.getTime()) || end <= start) fail(422, "The leave must end after it starts.", { field: "endAt" });
  if (end.getTime() <= ctx.nowMs) fail(422, "Leave must end in the future.", { field: "endAt" });
  if (db.leave.some((l) => l.providerId === provider.id && overlaps(start.getTime(), end.getTime(), new Date(l.startAt).getTime(), new Date(l.endAt).getTime())))
    fail(422, "This overlaps leave that is already recorded.", { field: "startAt" });
  const conflicts = conflictsFor(ctx, provider.id, start.getTime(), end.getTime());
  const leave = {
    id: ++db.seq.leave,
    providerId: provider.id,
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    status: (conflicts.length ? "pending" : "applied") as "pending" | "applied",
    createdAt: ctx.nowIso,
    createdBy: ctx.user.id,
    ...(conflicts.length ? {} : { appliedAt: ctx.nowIso }),
  };
  db.leave.push(leave);
  audit(ctx, {
    action: "roster:manage",
    entity: "leave",
    entityId: String(leave.id),
    outcome: "allowed",
    clinicId: provider.clinicId,
    detail: { change: "leave added", provider: provider.code, status: leave.status, conflicts: conflicts.length },
  });
  const result: LeaveResult = { leave, conflicts: conflicts.map((a) => toView(db, a)) };
  return { __status: 201, body: result };
};

function reassignOptions(ctx: Ctx, apptId: number) {
  const db = ctx.db;
  const appt = db.appointments.find((a) => a.id === apptId)!;
  const service = serviceOf(db, appt.serviceId);
  const start = new Date(appt.startAt);
  return db.providers
    .filter((x) => x.id !== appt.providerId && x.clinicId === appt.clinicId && x.active && service.providerIds.includes(x.id))
    .filter((x) => !slotProblem(db, x.id, appt.serviceId, start, { nowMs: ctx.nowMs, bookingWindowWeeks: 520 }))
    .filter((x) => !findOverlap(db, x.id, start.getTime(), new Date(appt.endAt).getTime()))
    .map((x) => ({ providerId: x.id, providerCode: x.code }));
}

function leaveFor(ctx: Ctx, id: string) {
  const leave = ctx.db.leave.find((l) => l.id === Number(id));
  if (!leave) fail(404, "That leave record does not exist.");
  const provider = providerOf(ctx.db, leave.providerId);
  requirePerm(ctx, "roster:manage", { clinicId: provider.clinicId }, "leave", leave.id);
  return { leave, provider };
}

const getLeaveConflicts: Handler = (ctx, p) => {
  const db = ctx.db;
  const { leave, provider } = leaveFor(ctx, p.id);
  const conflicts = leave.status === "pending" ? conflictsFor(ctx, provider.id, new Date(leave.startAt).getTime(), new Date(leave.endAt).getTime()) : [];
  const view: LeaveConflicts = {
    leave,
    provider: { ...provider, accountName: null, offers: [] },
    conflicts: conflicts.map((a) => ({ appointment: toView(db, a), options: reassignOptions(ctx, a.id) })),
  };
  return view;
};

const applyLeave: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const { leave, provider } = leaveFor(ctx, p.id);
  if (leave.status === "applied") fail(422, "This leave has already been applied.");
  const decisions = (req.body.decisions ?? {}) as Record<string, LeaveDecision>;
  const conflicts = conflictsFor(ctx, provider.id, new Date(leave.startAt).getTime(), new Date(leave.endAt).getTime());
  const missing = conflicts.filter((a) => !decisions[a.id]);
  if (missing.length) {
    fail(422, `${conflicts.length - missing.length} of ${conflicts.length} decided. Every booked appointment inside the leave needs a decision before it applies.`, {
      missing: missing.map((a) => a.id),
    });
  }
  for (const appt of conflicts) {
    const d = decisions[appt.id];
    if (d.type === "reassign") {
      const target = db.providers.find((x) => x.id === Number(d.providerId));
      const ok = target && reassignOptions(ctx, appt.id).some((o) => o.providerId === target.id);
      if (!target || !ok) {
        throw new HttpError(409, {
          detail: `${target?.code ?? "That provider"} is no longer free at ${fmtTime(appt.startAt)}. Nothing was changed. Choose again.`,
          appointmentId: appt.id,
        });
      }
      appt.providerId = target.id;
      invalidate(db);
      addEvent(ctx, appt.id, "Reassigned", "teal", `${provider.code} → ${target.code} (provider leave)`);
      audit(ctx, {
        action: "roster:manage",
        entity: "appointment",
        entityId: String(appt.id),
        outcome: "allowed",
        clinicId: appt.clinicId,
        detail: { change: "reassigned", from: provider.code, to: target.code },
      });
    } else {
      appt.status = "cancelled";
      appt.statusAt = ctx.nowIso;
      appt.statusBy = ctx.user.id;
      appt.cancelReason = "Provider leave";
      addEvent(ctx, appt.id, "Moved off provider leave", "grey", "To be rescheduled · added to the follow-up list");
      withdrawReminder(ctx, appt.id);
      addFollowUp(ctx, appt.id, appt.clinicId, "provider_leave");
      invalidate(db);
      audit(ctx, {
        action: "appointment:update",
        entity: "appointment",
        entityId: String(appt.id),
        outcome: "allowed",
        clinicId: appt.clinicId,
        detail: { change: "moved off provider leave", provider: provider.code },
      });
    }
  }
  leave.status = "applied";
  leave.appliedAt = ctx.nowIso;
  audit(ctx, {
    action: "roster:manage",
    entity: "leave",
    entityId: String(leave.id),
    outcome: "allowed",
    clinicId: provider.clinicId,
    detail: { change: "leave applied", provider: provider.code, decisions: conflicts.length },
  });
  return { leave, applied: conflicts.length };
};

/* ------------------------------------------------------------------ analytics */

function parseClinics(ctx: Ctx, raw: string | null): number[] {
  const ids = (raw ?? "")
    .split(",")
    .map(Number)
    .filter((id) => ctx.db.clinics.some((c) => c.id === id));
  return ids.length ? [...new Set(ids)].sort() : ctx.db.clinics.map((c) => c.id);
}

/** What GET /kpis and its CSV are filtered by (FR-9). */
interface KpiQuery {
  clinics: number[];
  service: string;
  period: string;
  provider: number | null;
  weekday: number | null;
  lead: string;
}

function parseKpiQuery(ctx: Ctx, query: URLSearchParams): KpiQuery {
  const clinics = parseClinics(ctx, query.get("clinics"));
  const whole = (raw: string | null) => (!raw || raw === "all" ? null : /^\d+$/.test(raw) ? Number(raw) : -1);
  const provider = whole(query.get("provider"));
  const weekday = whole(query.get("weekday"));
  const lead = query.get("lead") || "all";
  if (provider != null && !ctx.db.providers.some((x) => x.id === provider && clinics.includes(x.clinicId)))
    fail(422, "Choose a provider at one of the selected clinics.", { field: "provider" });
  if (weekday != null && (weekday < 1 || weekday > 7)) fail(422, "Choose a weekday from 1 (Monday) to 7 (Sunday).", { field: "weekday" });
  if (lead !== "all" && !LEAD_BANDS.some((b) => b.key === lead))
    fail(422, `Choose a lead time: ${LEAD_BANDS.map((b) => b.key).join(", ")}.`, { field: "lead" });
  return { clinics, service: query.get("service") || "all", period: query.get("period") || "12m", provider, weekday, lead };
}

function kpis(ctx: Ctx, q: KpiQuery): KpiResponse {
  const db = ctx.db;
  const { clinics, service, provider, weekday, lead } = q;
  const { from, to, label } = periodRange(todayKey(ctx), q.period);
  const filter = { service, from, to, providerId: provider ?? undefined, weekday: weekday ?? undefined, lead };
  const data = collect(db, { ...filter, clinics });
  return {
    periodLabel: label,
    from,
    to,
    clinics,
    service,
    provider,
    weekday,
    lead,
    providers: clinics.flatMap((id) => db.providers.filter((x) => x.clinicId === id).map((x) => ({ id: x.id, clinicId: id, code: x.code }))),
    totals: kpiValues(data.records, data.avail),
    perClinic: clinics.map((id) => {
      const c = clinicOf(db, id);
      const one = collect(db, { ...filter, clinics: [id] });
      return { clinicId: id, name: c.name, shortName: c.shortName, kpi: kpiValues(one.records, one.avail) };
    }),
    byWeekday: noShowByWeekday(data.records),
    byMonth: noShowByMonth(data.records, clinics),
  };
}

const getKpis: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "analytics:read", {}, "kpis", req.query.get("clinics") ?? "all");
  const q = parseKpiQuery(ctx, req.query);
  return memo(ctx.db, `kpis:${JSON.stringify(q)}:${todayKey(ctx)}`, () => kpis(ctx, q));
};

const getBreakdown: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "analytics:read", {}, "kpis", req.query.get("clinic") ?? "own");
  const db = ctx.db;
  const clinicId = Number(req.query.get("clinic") || ctx.user.clinicId || 1);
  const clinic = db.clinics.find((c) => c.id === clinicId);
  if (!clinic) fail(404, "That clinic does not exist.");
  const service = req.query.get("service") || "all";
  const { from, to, label } = periodRange(todayKey(ctx), req.query.get("period") || "12m");
  return memo(db, `breakdown:${clinicId}:${service}:${from}:${to}`, () => {
    const data = collect(db, { clinics: [clinicId], service, from, to });
    const totals = kpiValues(data.records, data.avail);
    const result: BreakdownResponse = {
      periodLabel: label,
      from,
      to,
      clinicId,
      clinicName: clinic.name,
      service,
      totals: { ...totals, appointments: totals.eligible },
      byProvider: db.providers
        .filter((x) => x.clinicId === clinicId)
        .map((x) => {
          const one = collect(db, { clinics: [clinicId], service, from, to, providerId: x.id });
          const k = kpiValues(one.records, one.avail);
          return { providerId: x.id, code: x.code, appointments: k.eligible, noShowRate: k.noShowRate, utilisation: k.utilisation, unusedHours: k.unusedHours };
        })
        .filter((r) => r.appointments > 0),
      byLead: noShowByLead(data.records),
    };
    return result;
  });
};

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

const exportKpis: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "analytics:read", {}, "kpis", "export");
  const q = parseKpiQuery(ctx, req.query);
  const k = kpis(ctx, q);
  const filters = [
    `service: ${q.service}`,
    `provider: ${k.providers.find((x) => x.id === q.provider)?.code ?? "all"}`,
    `weekday: ${q.weekday ? WEEKDAY_NAMES[q.weekday] : "all"}`,
    `lead time: ${LEAD_BANDS.find((b) => b.key === q.lead)?.band ?? "all"}`,
  ].join(" · ");
  const pct = (v: number) => (v * 100).toFixed(2);
  const header = ["clinic", "eligible_appointments", "no_show_rate_pct", "utilisation_pct", "unused_hours", "cancellation_rate_pct", "median_lead_days", "average_delay_minutes"];
  const row = (name: string, v: KpiResponse["totals"]) => [
    name,
    v.eligible,
    pct(v.noShowRate),
    pct(v.utilisation),
    Math.round(v.unusedHours),
    pct(v.cancellationRate),
    v.medianLeadDays.toFixed(1),
    v.averageDelayMinutes.toFixed(1),
  ];
  const csv = toCsv([
    [`# HACMS KPI export · ${k.periodLabel} (${k.from} to ${k.to}, end exclusive) · ${filters} · synthetic data`],
    header,
    ...k.perClinic.map((c) => row(c.name, c.kpi)),
    row("All selected clinics", k.totals),
  ]);
  audit(ctx, { action: "analytics:export", entity: "kpis", entityId: q.clinics.join(","), outcome: "allowed", clinicId: null });
  return { __text: csv };
};

/* ------------------------------------------------------------------ scenarios */

function withName(ctx: Ctx, run: ScenarioRun): ScenarioRun {
  return { ...run, createdByName: ctx.db.users.find((u) => u.id === run.createdBy)?.name ?? "Unknown user" };
}

const getBaseline: Handler = (ctx) => {
  requirePerm(ctx, "scenario:run", {}, "scenario", null);
  const b = memo(ctx.db, "baseline", () => baselineStats(ctx.db));
  return { assumptions: b.assumptions, metrics: b.metrics, periodLabel: b.periodLabel };
};

const runScenario: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "scenario:run", {}, "scenario", null);
  const db = ctx.db;
  const b = baselineStats(db);
  const coverage = num(req.body.reminderCoverage, "Reminder coverage");
  const review = num(req.body.reviewMinutes, "Review length");
  const walkIn = num(req.body.walkInSlots, "Walk-in slots");
  if (coverage < 0 || coverage > 1) fail(422, "Reminder coverage must be between 0% and 100%.");
  if (review < 10 || review > 30 || review % 5) fail(422, "Review length must be 10 to 30 minutes, in steps of 5.");
  if (walkIn < 0 || walkIn > 10) fail(422, "Walk-in slots must be between 0 and 10 a day.");
  const assumptions: ScenarioAssumptions = {
    reminderCoverage: Math.round(coverage * 100) / 100,
    reviewMinutes: review,
    walkInSlots: walkIn,
    overbooking: bool(req.body.overbooking),
  };
  const run: ScenarioRun = {
    id: ++db.seq.scenario,
    number: db.seq.scenario,
    createdAt: ctx.nowIso,
    createdBy: ctx.user.id,
    assumptions,
    baselineAssumptions: b.assumptions,
    baseline: b.metrics,
    result: runModel(b, assumptions),
    baselinePeriod: b.periodLabel,
    data: "Synthetic, fixed random seed",
  };
  db.scenarios.push(run);
  audit(ctx, {
    action: "scenario:run",
    entity: "scenario",
    entityId: `#${run.number}`,
    outcome: "allowed",
    clinicId: null,
    detail: { assumptions: describeAssumptions(assumptions, b.assumptions) },
  });
  return { __status: 201, body: withName(ctx, run) };
};

const listScenarios: Handler = (ctx) => {
  requirePerm(ctx, "scenario:run", {}, "scenario", null);
  return [...ctx.db.scenarios].sort((a, b) => b.number - a.number).map((r) => withName(ctx, r));
};

const getScenario: Handler = (ctx, p) => {
  requirePerm(ctx, "scenario:run", {}, "scenario", p.id);
  const run = ctx.db.scenarios.find((r) => r.id === Number(p.id));
  if (!run) fail(404, "That scenario run does not exist.");
  return withName(ctx, run);
};

const exportScenario: Handler = (ctx, p) => {
  requirePerm(ctx, "scenario:run", {}, "scenario", p.id);
  const run = ctx.db.scenarios.find((r) => r.id === Number(p.id));
  if (!run) fail(404, "That scenario run does not exist.");
  const m = (k: keyof ScenarioRun["result"], scale = 1, digits = 1) => [(run.baseline[k] * scale).toFixed(digits), (run.result[k] * scale).toFixed(digits)];
  const csv = toCsv([
    [`# HACMS scenario run #${run.number} · ${run.createdAt} · ESTIMATE, not a measured outcome · baseline ${run.baselinePeriod}`],
    ["assumption", "baseline", "scenario"],
    ["reminder_coverage_pct", Math.round(run.baselineAssumptions.reminderCoverage * 100), Math.round(run.assumptions.reminderCoverage * 100)],
    ["review_minutes", run.baselineAssumptions.reviewMinutes, run.assumptions.reviewMinutes],
    ["walk_in_slots_per_day", run.baselineAssumptions.walkInSlots, run.assumptions.walkInSlots],
    ["simulated_overbooking", "off", run.assumptions.overbooking ? "on" : "off"],
    [],
    ["measure", "baseline", "scenario"],
    ["no_show_rate_pct", ...m("noShowRate", 100)],
    ["utilisation_pct", ...m("utilisation", 100)],
    ["unused_hours", ...m("unusedHours", 1, 0)],
    ["unserved_requests_14_days", ...m("unservedRequests", 1, 0)],
    ["mean_wait_minutes", ...m("meanWaitMinutes", 1, 1)],
  ]);
  return { __text: csv };
};

export const MANAGE_ROUTES: [string, string, Handler][] = [
  ["PATCH", "/services/:id", updateService],
  ["POST", "/services", createService],
  ["PATCH", "/clinics/:id/hours", updateClinicHours],
  ["GET", "/providers/:id/roster", getRoster],
  ["PUT", "/providers/:id/roster", putRoster],
  ["POST", "/providers/:id/leave", addLeave],
  ["GET", "/leave/:id/conflicts", getLeaveConflicts],
  ["POST", "/leave/:id/apply", applyLeave],
  ["GET", "/kpis", getKpis],
  ["GET", "/kpis/breakdown", getBreakdown],
  ["GET", "/kpis/export.csv", exportKpis],
  ["GET", "/scenarios/baseline", getBaseline],
  ["POST", "/scenarios", runScenario],
  ["GET", "/scenarios", listScenarios],
  ["GET", "/scenarios/:id", getScenario],
  ["GET", "/scenarios/:id/export.csv", exportScenario],
];
