/**
 * Mock API: the reception and provider workflows.
 * Routes follow docs/design/ui-ux/screen-inventory.md.
 */
import type {
  Appointment,
  AppointmentStatus,
  AttendanceView,
  BookingResult,
  CalendarWeek,
  DashboardRow,
  DashboardToday,
  FollowUpView,
  PatientDetail,
  PatientSearch,
  RemindersView,
  SessionsView,
  SlotsResponse,
} from "../types";
import { STATUS_LABEL, fmtDayShort, fmtRange, fmtTime } from "../format";
import { DAY, HOUR, MINUTE, addDaysKey, dayKey, fromDayKey, hmToMinutes, minutesToHm, startOfWeekKey } from "../time";
import { HttpError, addEvent, addFollowUp, audit, bool, fail, num, queueReminder, requirePerm, str, withdrawReminder, type Ctx, type Handler } from "./core";
import {
  appointmentsOn,
  clinicOf,
  findOverlap,
  freeIntervals,
  getAppointment,
  historyFor,
  invalidate,
  leaveOn,
  memo,
  providerOf,
  reminderFor,
  rosterDay,
  rosteredMinutes,
  serviceMinutes,
  serviceOf,
  slotCount,
  slotProblem,
  slotsFor,
  toView,
} from "./domain";
import { clinicNoShowRate, reminderCoverage } from "./kpi";
import { patientCode } from "./reference";

/* ------------------------------------------------------------------ helpers */

export function appointmentOr404(ctx: Ctx, id: string | number): Appointment {
  const appt = getAppointment(ctx.db, Number(id));
  if (!appt) fail(404, "That appointment does not exist.");
  return appt;
}

/** The clinic a request works on: the user's own, or any clinic for an administrator. */
export function clinicFor(ctx: Ctx, requested: string | null): number {
  if (ctx.user.role === "administrator") {
    const id = Number(requested ?? 1);
    if (!ctx.db.clinics.some((c) => c.id === id)) fail(404, "That clinic does not exist.");
    return id;
  }
  if (requested && Number(requested) !== ctx.user.clinicId) return Number(requested); // checked by requirePerm
  return ctx.user.clinicId!;
}

const todayKey = (ctx: Ctx) => dayKey(new Date(ctx.nowMs));

function readAppointment(ctx: Ctx, id: string, permission = "appointment:read"): Appointment {
  const appt = appointmentOr404(ctx, id);
  requirePerm(ctx, permission, { clinicId: appt.clinicId, providerId: appt.providerId }, "appointment", appt.id);
  return appt;
}

/* ------------------------------------------------------------------ dashboard */

const getDashboard: Handler = (ctx, _p, req) => {
  const clinicId = clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "dashboard:read", { clinicId }, "dashboard", clinicId);
  const db = ctx.db;
  const key = todayKey(ctx);
  const clinic = clinicOf(db, clinicId);
  const providers = db.providers.filter((p) => p.clinicId === clinicId);
  const rostered = providers.filter((p) => rosterDay(db, p, key));
  const todays = providers.flatMap((p) => appointmentsOn(db, p.id, key)).sort((a, b) => (a.startAt < b.startAt ? -1 : 1));

  const live = todays.filter((a) => a.status !== "cancelled" && a.status !== "late_cancelled");
  const unusedSlots = rostered.reduce((n, p) => n + slotCount(freeIntervals(db, p, key)), 0);
  const rate = memo(db, `ns12:${clinicId}:${key}`, () => clinicNoShowRate(db, clinicId, key));
  const stillBooked = live.filter((a) => a.status === "booked").length;
  const recordedNoShows = live.filter((a) => a.status === "no_show").length;
  const estimatedNoShows = recordedNoShows + Math.round(stillBooked * rate);
  const avgMinutes = live.length ? live.reduce((s, a) => s + (new Date(a.endAt).getTime() - new Date(a.startAt).getTime()) / MINUTE, 0) / live.length : 20;

  const tomorrow = addDaysKey(key, 1);
  const clinicAppts = new Set(db.appointments.filter((a) => a.clinicId === clinicId).map((a) => a.id));
  const remindersDueTomorrow = db.reminders.filter(
    (r) => r.status === "queued" && dayKey(new Date(r.sendAt)) === tomorrow && clinicAppts.has(r.appointmentId),
  ).length;
  const prompt = db.settings.noShowPromptMinutes * MINUTE;

  const rows: DashboardRow[] = todays.map((a) => {
    let action: DashboardRow["action"] = "view";
    if (a.status === "booked") action = new Date(a.startAt).getTime() + prompt <= ctx.nowMs ? "record_outcome" : "check_in";
    else if (a.status === "arrived") action = "mark_attended";
    else if (a.status === "no_show") action = "view_history";
    else if (a.status === "late_cancelled" || a.status === "cancelled") action = "rebook";
    return { appointment: toView(db, a), action };
  });

  const result: DashboardToday = {
    date: key,
    clinicName: clinic.name,
    clinicShort: clinic.shortName,
    providersRostered: rostered.length,
    bookableSlots: live.length + unusedSlots,
    booked: live.length,
    unusedSlots,
    checkedIn: todays.filter((a) => a.arrivedAt).length,
    noShowRate12m: rate,
    followUps: db.followUps.filter((f) => f.clinicId === clinicId && !f.closedAt).length,
    remindersDueTomorrow,
    capacityAtRisk: {
      hours: (unusedSlots * 20 + estimatedNoShows * avgMinutes) / 60,
      unusedSlots,
      estimatedNoShows,
      expectedToAttend: Math.max(0, live.length - estimatedNoShows),
    },
    providers: providers.map((p) => ({ id: p.id, code: p.code })),
    rows,
  };
  return result;
};

/* ------------------------------------------------------------------ booking */

const getSlots: Handler = (ctx, _p, req) => {
  const serviceId = num(req.query.get("service"), "Service");
  const providerId = num(req.query.get("provider"), "Provider");
  const date = str(req.query.get("date"), "Date");
  const service = ctx.db.services.find((s) => s.id === serviceId);
  if (!service) fail(404, "That service does not exist.");
  requirePerm(ctx, "appointment:read", { clinicId: service.clinicId }, "slots", null);
  const excludeId = req.query.get("exclude") ? Number(req.query.get("exclude")) : undefined;
  const { rostered, duration, slots } = slotsFor(ctx.db, providerId, serviceId, date, { nowMs: ctx.nowMs, bookingWindowWeeks: ctx.db.settings.bookingWindowWeeks, excludeId });
  const res: SlotsResponse = { date, durationMinutes: duration, rostered, slots };
  return res;
};

/** A booking request a second receptionist "wins" a moment earlier (demo of scenario 1). */
function simulateRace(ctx: Ctx, providerId: number, serviceId: number, start: Date, end: Date, clinicId: number): void {
  const rival = ctx.db.users.find((u) => u.clinicId === clinicId && u.role === "reception" && u.id !== ctx.user.id && u.active) ?? ctx.user;
  const write = (db: typeof ctx.db) => {
    db.demo.raceNextBooking = false;
    if (findOverlap(db, providerId, start.getTime(), end.getTime())) return;
    const appt: Appointment = {
      id: ++db.seq.appointment,
      clinicId,
      serviceId,
      providerId,
      patientId: 1 + ((db.seq.appointment * 7919) % db.patientCount),
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      bookedAt: new Date(ctx.nowMs - 2000).toISOString(),
      bookedBy: rival.id,
      status: "booked",
    };
    db.appointments.push(appt);
    db.audit.push({
      id: ++db.seq.audit,
      at: appt.bookedAt,
      userId: rival.id,
      action: "appointment:create",
      entity: "appointment",
      entityId: String(appt.id),
      outcome: "allowed",
      clinicId,
    });
    invalidate(db);
  };
  write(ctx.db);
  ctx.side.push(write);
}

const createAppointment: Handler = (ctx, _p, req) => {
  const b = req.body;
  const db = ctx.db;
  const serviceId = num(b.serviceId, "Service");
  const providerId = num(b.providerId, "Provider");
  const service = db.services.find((s) => s.id === serviceId);
  const provider = db.providers.find((p) => p.id === providerId);
  if (!service || !provider) fail(422, "Choose a service and a provider.");
  requirePerm(ctx, "appointment:create", { clinicId: service.clinicId }, "appointment", null);
  if (provider.clinicId !== service.clinicId) fail(422, "The provider does not work at this service's clinic.");

  let patientId = b.patientId != null ? num(b.patientId, "Patient") : NaN;
  if (Number.isNaN(patientId) && typeof b.patientCode === "string") {
    const m = /^PT-?(\d{1,5})$/i.exec(b.patientCode.trim());
    patientId = m ? Number(m[1]) : NaN;
  }
  if (!(patientId >= 1 && patientId <= db.patientCount)) fail(422, "Choose an existing patient reference, or add a new one first.", { field: "patient" });

  const startAt = new Date(str(b.startAt, "Slot"));
  if (Number.isNaN(startAt.getTime())) fail(422, "Choose a slot before you confirm.", { field: "slot" });
  const problem = slotProblem(db, providerId, serviceId, startAt, { nowMs: ctx.nowMs, bookingWindowWeeks: db.settings.bookingWindowWeeks });
  if (problem) fail(422, problem, { field: "slot" });
  const minutes = serviceMinutes(service, dayKey(startAt));
  const endAt = new Date(startAt.getTime() + minutes * MINUTE);

  if (db.demo.raceNextBooking) simulateRace(ctx, providerId, serviceId, startAt, endAt, service.clinicId);

  // The exclusion constraint: a provider never holds two overlapping appointments.
  const clash = findOverlap(db, providerId, startAt.getTime(), endAt.getTime());
  if (clash) {
    audit(
      ctx,
      {
        action: "appointment:create",
        entity: "appointment",
        entityId: null,
        outcome: "denied",
        clinicId: service.clinicId,
        detail: { reason: "double booking", provider: provider.code },
      },
      true,
    );
    throw new HttpError(409, {
      detail: `provider ${provider.id} already has an appointment in that period`,
      conflict: { providerCode: provider.code, startAt: clash.startAt, endAt: clash.endAt },
    });
  }

  const appt: Appointment = {
    id: ++db.seq.appointment,
    clinicId: service.clinicId,
    serviceId,
    providerId,
    patientId,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    bookedAt: ctx.nowIso,
    bookedBy: ctx.user.id,
    status: "booked",
  };
  db.appointments.push(appt);
  invalidate(db);

  const wantsReminder = b.queueReminder !== false;
  let reminder: BookingResult["reminder"] = { status: "skipped", sendAt: null, reason: "Not requested at booking" };
  if (wantsReminder) {
    const channel = b.channel === "email" ? "email" : db.settings.reminderChannel;
    const r = queueReminder(ctx, appt.id, startAt.getTime(), channel);
    reminder = { status: r.status, sendAt: r.sendAt, reason: r.status === "skipped" ? `The appointment is less than ${db.settings.reminderHours} hours away` : null };
  }

  if (b.followUpId != null) {
    const f = db.followUps.find((x) => x.id === Number(b.followUpId) && !x.closedAt);
    if (f) {
      f.closedAt = ctx.nowIso;
      f.closeReason = `Rebooked as #${appt.id}`;
      f.closedBy = ctx.user.id;
      addEvent(ctx, f.appointmentId, "Follow-up closed", "grey", `Rebooked as #${appt.id}`);
    }
  }

  audit(ctx, { action: "appointment:create", entity: "appointment", entityId: String(appt.id), outcome: "allowed", clinicId: appt.clinicId });
  const result: BookingResult = {
    appointment: toView(db, appt),
    reminder,
    location: `/appointments/${appt.id}`,
    writes: [
      { label: "Appointment saved", detail: `appointments #${appt.id} · status booked` },
      { label: "Status history appended", detail: `booked · ${fmtDayShort(appt.bookedAt).slice(4)} ${fmtTime(appt.bookedAt)} · ${ctx.user.name}` },
      { label: "Audit entry written", detail: "appointment:create · allowed" },
    ],
  };
  return { __status: 201, body: result };
};

const getAppointmentById: Handler = (ctx, p) => toView(ctx.db, readAppointment(ctx, p.id));

const getHistory: Handler = (ctx, p) => historyFor(ctx.db, readAppointment(ctx, p.id));

const reschedule: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const appt = appointmentOr404(ctx, p.id);
  requirePerm(ctx, "appointment:update", { clinicId: appt.clinicId }, "appointment", appt.id);
  if (appt.status !== "booked" || new Date(appt.startAt).getTime() <= ctx.nowMs) fail(422, "Only a booked appointment that has not started can be rescheduled.");
  const providerId = num(req.body.providerId ?? appt.providerId, "Provider");
  const provider = db.providers.find((x) => x.id === providerId);
  if (!provider || provider.clinicId !== appt.clinicId) fail(422, "Choose a provider at the same clinic.");
  const startAt = new Date(str(req.body.startAt, "Slot"));
  if (Number.isNaN(startAt.getTime())) fail(422, "Choose a slot before you confirm.", { field: "slot" });
  const problem = slotProblem(db, providerId, appt.serviceId, startAt, { nowMs: ctx.nowMs, bookingWindowWeeks: db.settings.bookingWindowWeeks, excludeId: appt.id });
  if (problem) fail(422, problem, { field: "slot" });
  const minutes = serviceMinutes(serviceOf(db, appt.serviceId), dayKey(startAt));
  const endAt = new Date(startAt.getTime() + minutes * MINUTE);
  const clash = findOverlap(db, providerId, startAt.getTime(), endAt.getTime(), appt.id);
  if (clash) {
    audit(
      ctx,
      { action: "appointment:update", entity: "appointment", entityId: String(appt.id), outcome: "denied", clinicId: appt.clinicId, detail: { reason: "double booking" } },
      true,
    );
    throw new HttpError(409, {
      detail: `provider ${providerId} already has an appointment in that period`,
      conflict: { providerCode: provider.code, startAt: clash.startAt, endAt: clash.endAt },
    });
  }

  const from = `${fmtDayShort(appt.startAt)}, ${fmtRange(appt.startAt, appt.endAt)} · ${providerOf(db, appt.providerId).code}`;
  appt.providerId = providerId;
  appt.startAt = startAt.toISOString();
  appt.endAt = endAt.toISOString();
  invalidate(db);
  const to = `${fmtDayShort(appt.startAt)}, ${fmtRange(appt.startAt, appt.endAt)} · ${provider.code}`;
  addEvent(ctx, appt.id, "Rescheduled", "teal", `${from} → ${to}`);

  const old = reminderFor(db, appt.id);
  if (old && old.status !== "skipped") queueReminder(ctx, appt.id, startAt.getTime(), old.channel);
  else if (!old) queueReminder(ctx, appt.id, startAt.getTime(), db.settings.reminderChannel);
  audit(ctx, {
    action: "appointment:update",
    entity: "appointment",
    entityId: String(appt.id),
    outcome: "allowed",
    clinicId: appt.clinicId,
    detail: { change: "rescheduled", from, to },
  });
  return { __status: 201, body: toView(db, appt) };
};

const cancel: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const appt = appointmentOr404(ctx, p.id);
  requirePerm(ctx, "appointment:update", { clinicId: appt.clinicId }, "appointment", appt.id);
  const startMs = new Date(appt.startAt).getTime();
  if (!["booked", "arrived"].includes(appt.status)) fail(422, "This appointment is not open, so it cannot be cancelled.");
  if (startMs <= ctx.nowMs) fail(422, "This appointment has started. Record the outcome instead.");
  const reason = str(req.body.reason, "Reason", { max: 80 });
  const note = str(req.body.note, "Note", { optional: true, max: 500 });
  const notice = startMs - ctx.nowMs;
  const status: AppointmentStatus = notice >= db.settings.lateCancelHours * HOUR ? "cancelled" : "late_cancelled";
  appt.status = status;
  appt.statusAt = ctx.nowIso;
  appt.statusBy = ctx.user.id;
  appt.cancelReason = reason;
  if (note) appt.note = note;
  addEvent(ctx, appt.id, STATUS_LABEL[status], status === "cancelled" ? "grey" : "amber", [reason, note].filter(Boolean).join(" · "));
  withdrawReminder(ctx, appt.id);
  if (status === "late_cancelled" || bool(req.body.addFollowUp)) addFollowUp(ctx, appt.id, appt.clinicId, status === "late_cancelled" ? "late_cancelled" : "cancelled");
  invalidate(db);
  audit(ctx, { action: "appointment:update", entity: "appointment", entityId: String(appt.id), outcome: "allowed", clinicId: appt.clinicId, detail: { change: status, reason } });
  return toView(db, appt);
};

const checkIn: Handler = (ctx, p) => {
  const appt = appointmentOr404(ctx, p.id);
  requirePerm(ctx, "attendance:record", { clinicId: appt.clinicId, providerId: appt.providerId }, "appointment", appt.id);
  if (appt.status !== "booked") fail(422, `This appointment is ${STATUS_LABEL[appt.status].toLowerCase()}, so it cannot be checked in.`);
  if (dayKey(new Date(appt.startAt)) !== todayKey(ctx)) fail(422, "Check-in opens on the day of the appointment.");
  appt.status = "arrived";
  appt.arrivedAt = ctx.nowIso;
  appt.statusAt = ctx.nowIso;
  appt.statusBy = ctx.user.id;
  addEvent(ctx, appt.id, "Checked in", "teal");
  audit(ctx, { action: "attendance:record", entity: "appointment", entityId: String(appt.id), outcome: "allowed", clinicId: appt.clinicId, detail: { change: "arrived" } });
  return toView(ctx.db, appt);
};

const OUTCOMES: AppointmentStatus[] = ["attended", "no_show", "late_cancelled", "cancelled"];
const OUTCOME_LABEL: Record<string, string> = { attended: "Marked attended", no_show: "No-show recorded", late_cancelled: "Late cancelled", cancelled: "Cancelled" };

const recordOutcome: Handler = (ctx, p, req) => {
  const db = ctx.db;
  const appt = appointmentOr404(ctx, p.id);
  requirePerm(ctx, "attendance:record", { clinicId: appt.clinicId, providerId: appt.providerId }, "appointment", appt.id);
  const outcome = str(req.body.outcome, "Outcome") as AppointmentStatus;
  if (!OUTCOMES.includes(outcome)) fail(422, "Choose an outcome.", { field: "outcome" });
  const note = str(req.body.note, "Note", { optional: true, max: 500 });
  const override = bool(req.body.override);
  const startMs = new Date(appt.startAt).getTime();
  if (appt.status === outcome) fail(422, `${STATUS_LABEL[outcome]} is already recorded for this appointment.`);
  if (outcome === "attended" && ctx.nowMs < startMs) {
    if (!override) fail(422, "Attended cannot be recorded before the scheduled start without an override and a reason.", { field: "override" });
    if (!note) fail(422, "Give a reason for the override.", { field: "note" });
  }
  if (outcome === "no_show" && ctx.nowMs < startMs) fail(422, "A no-show can be recorded once the appointment has started.", { field: "outcome" });
  if (ctx.user.role === "provider" && outcome !== "attended") fail(422, "Providers record attended. Reception records the other outcomes.");

  const previous = appt.status;
  appt.status = outcome;
  appt.statusAt = ctx.nowIso;
  appt.statusBy = ctx.user.id;
  if (note) appt.note = note;
  const corrected = previous !== "booked" && previous !== "arrived";
  addEvent(
    ctx,
    appt.id,
    corrected ? `Outcome corrected to ${STATUS_LABEL[outcome].toLowerCase()}` : OUTCOME_LABEL[outcome],
    outcome === "attended" ? "teal" : outcome === "no_show" ? "red" : outcome === "late_cancelled" ? "amber" : "grey",
    [override ? "Override before start" : "", note].filter(Boolean).join(" · ") || undefined,
  );
  if (outcome !== "attended") withdrawReminder(ctx, appt.id);
  if (outcome === "no_show" || outcome === "late_cancelled") addFollowUp(ctx, appt.id, appt.clinicId, outcome);
  if (outcome === "attended") {
    const open = db.followUps.find((f) => f.appointmentId === appt.id && !f.closedAt);
    if (open) {
      open.closedAt = ctx.nowIso;
      open.closeReason = "Outcome corrected to attended";
      open.closedBy = ctx.user.id;
    }
  }
  invalidate(db);
  audit(ctx, {
    action: "attendance:record",
    entity: "appointment",
    entityId: String(appt.id),
    outcome: "allowed",
    clinicId: appt.clinicId,
    detail: { from: previous, to: outcome, override },
  });
  return { appointment: toView(db, appt), history: historyFor(db, appt) };
};

/* ------------------------------------------------------------------ patients */

function upcomingFor(ctx: Ctx, patientId: number, clinicId: number): Appointment[] {
  return ctx.db.appointments
    .filter((a) => a.patientId === patientId && a.clinicId === clinicId && (a.status === "booked" || a.status === "arrived") && new Date(a.endAt).getTime() >= ctx.nowMs)
    .sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
}

const searchPatients: Handler = (ctx, _p, req) => {
  const clinicId = clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "patient:read", { clinicId }, "patient", null);
  const raw = (req.query.get("q") ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const db = ctx.db;
  let ids: number[] = [];
  if (raw) {
    const q = /^\d+$/.test(raw) ? raw : raw.startsWith("PT") ? raw.replace(/^PT-?/, "PT-") : raw;
    for (let id = 1; id <= db.patientCount && ids.length < 25; id += 1) if (patientCode(id).includes(q)) ids.push(id);
  } else {
    const key = todayKey(ctx);
    ids = [
      ...new Set(
        db.appointments
          .filter((a) => a.clinicId === clinicId && dayKey(new Date(a.startAt)) === key)
          .sort((a, b) => (a.startAt < b.startAt ? -1 : 1))
          .map((a) => a.patientId),
      ),
    ].slice(0, 12);
  }
  const result: PatientSearch = {
    query: raw,
    nextFreeCode: patientCode(db.patientCount + 1),
    matches: ids.map((id) => {
      const next = upcomingFor(ctx, id, clinicId)[0];
      return { patientId: id, patientCode: patientCode(id), next: next ? toView(db, next) : null };
    }),
  };
  return result;
};

const getPatient: Handler = (ctx, p, req) => {
  const clinicId = clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "patient:read", { clinicId }, "patient", p.id);
  const id = Number(p.id);
  if (!(id >= 1 && id <= ctx.db.patientCount)) fail(404, "That patient reference does not exist.");
  const mine = ctx.db.appointments.filter((a) => a.patientId === id && a.clinicId === clinicId);
  const upcoming = upcomingFor(ctx, id, clinicId);
  const upcomingIds = new Set(upcoming.map((a) => a.id));
  const past = mine
    .filter((a) => !upcomingIds.has(a.id))
    .sort((a, b) => (a.startAt < b.startAt ? 1 : -1))
    .slice(0, 10);
  const detail: PatientDetail = { patientId: id, patientCode: patientCode(id), upcoming: upcoming.map((a) => toView(ctx.db, a)), past: past.map((a) => toView(ctx.db, a)) };
  return detail;
};

const createPatient: Handler = (ctx) => {
  requirePerm(ctx, "patient:create", { clinicId: ctx.user.clinicId }, "patient", null);
  ctx.db.patientCount += 1;
  const id = ctx.db.patientCount;
  audit(ctx, { action: "patient:create", entity: "patient", entityId: patientCode(id), outcome: "allowed", clinicId: ctx.user.clinicId });
  return { __status: 201, body: { patientId: id, patientCode: patientCode(id) } };
};

/* ------------------------------------------------------------------ follow-ups and attendance */

const listFollowUps: Handler = (ctx, _p, req) => {
  const clinicId = clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "followup:manage", { clinicId }, "follow_up", null);
  const list: FollowUpView[] = ctx.db.followUps
    .filter((f) => f.clinicId === clinicId && !f.closedAt)
    .sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1))
    .map((f) => ({ id: f.id, reason: f.reason, addedAt: f.addedAt, appointment: toView(ctx.db, getAppointment(ctx.db, f.appointmentId)!) }));
  return list;
};

const closeFollowUp: Handler = (ctx, p, req) => {
  const f = ctx.db.followUps.find((x) => x.id === Number(p.id));
  if (!f) fail(404, "That follow-up does not exist.");
  requirePerm(ctx, "followup:manage", { clinicId: f.clinicId }, "follow_up", f.id);
  if (f.closedAt) fail(422, "This follow-up is already closed.");
  const reason = str(req.body.reason, "Reason", { max: 120 });
  f.closedAt = ctx.nowIso;
  f.closeReason = reason;
  f.closedBy = ctx.user.id;
  addEvent(ctx, f.appointmentId, "Follow-up closed", "grey", reason);
  audit(ctx, { action: "followup:close", entity: "follow_up", entityId: String(f.id), outcome: "allowed", clinicId: f.clinicId, detail: { reason } });
  return { ok: true };
};

const getAttendance: Handler = (ctx, _p, req) => {
  const clinicId = clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "attendance:record", { clinicId }, "attendance", null);
  const key = todayKey(ctx);
  const inClinic = ctx.db.appointments.filter((a) => a.clinicId === clinicId);
  const needs = inClinic
    .filter((a) => (a.status === "booked" || a.status === "arrived") && new Date(a.startAt).getTime() <= ctx.nowMs)
    .sort((a, b) => (a.startAt < b.startAt ? 1 : -1));
  const recorded = inClinic
    .filter((a) => a.statusAt && dayKey(new Date(a.statusAt)) === key && ["attended", "no_show", "late_cancelled", "cancelled"].includes(a.status))
    .sort((a, b) => ((a.statusAt ?? "") < (b.statusAt ?? "") ? 1 : -1))
    .slice(0, 30);
  const view: AttendanceView = { date: key, needsOutcome: needs.map((a) => toView(ctx.db, a)), recorded: recorded.map((a) => toView(ctx.db, a)) };
  return view;
};

/* ------------------------------------------------------------------ reminders */

const listReminders: Handler = (ctx, _p, req) => {
  const requested = req.query.get("clinic");
  const clinicId = ctx.user.role === "administrator" && !requested ? null : clinicFor(ctx, requested);
  requirePerm(ctx, "reminder:read", { clinicId }, "reminder", null);
  const db = ctx.db;
  const clinics = clinicId == null ? db.clinics.map((c) => c.id) : [clinicId];
  const byId = new Map(db.appointments.map((a) => [a.id, a]));
  const mine = db.reminders.filter((r) => clinics.includes(byId.get(r.appointmentId)?.clinicId ?? -1));
  const state = req.query.get("state");
  const lo = ctx.nowMs - 3 * DAY;
  const hi = ctx.nowMs + 3 * DAY;
  const rows = mine
    .filter((r) => r.status !== "skipped" || state === "skipped")
    .filter((r) => !state || state === "all" || r.status === state)
    .filter((r) => {
      const t = new Date(r.sendAt).getTime();
      return t >= lo && t <= hi;
    })
    .sort((a, b) => (a.sendAt < b.sendAt ? 1 : -1))
    .slice(0, 60)
    .map((r) => {
      const a = byId.get(r.appointmentId)!;
      return { id: r.id, patientCode: patientCode(a.patientId), appointmentId: a.id, channel: r.channel, sendAt: r.sendAt, appointmentAt: a.startAt, status: r.status };
    });
  const view: RemindersView = {
    date: todayKey(ctx),
    stats: {
      queued: mine.filter((r) => r.status === "queued").length,
      sent: mine.filter((r) => r.status === "sent").length,
      failed: mine.filter((r) => r.status === "failed").length,
      coverage: memo(db, `cov:${clinics.join(",")}`, () => reminderCoverage(db, clinics, todayKey(ctx))),
    },
    rows,
  };
  return view;
};

const requeueFailed: Handler = (ctx, _p, req) => {
  const requested = (req.body.clinic as string | undefined) ?? null;
  const clinicId = ctx.user.role === "administrator" && !requested ? null : clinicFor(ctx, requested);
  requirePerm(ctx, "reminder:manage", { clinicId }, "reminder", null);
  const db = ctx.db;
  const byId = new Map(db.appointments.map((a) => [a.id, a]));
  let count = 0;
  for (const r of db.reminders) {
    const a = byId.get(r.appointmentId);
    if (!a || r.status !== "failed" || (clinicId != null && a.clinicId !== clinicId)) continue;
    if (a.status !== "booked" || new Date(a.startAt).getTime() - ctx.nowMs < 2 * HOUR) continue;
    r.status = "queued";
    r.sendAt = new Date(ctx.nowMs + HOUR).toISOString();
    r.attempts += 1;
    r.changedAt = ctx.nowIso;
    count += 1;
  }
  audit(ctx, { action: "reminder:requeue", entity: "reminder", entityId: null, outcome: "allowed", clinicId, detail: { count } });
  return { requeued: count };
};

/* ------------------------------------------------------------------ calendar and sessions */

const getCalendar: Handler = (ctx, _p, req) => {
  const db = ctx.db;
  const clinicId = ctx.user.role === "provider" ? ctx.user.clinicId! : clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "calendar:read", { clinicId }, "calendar", null);
  const clinic = clinicOf(db, clinicId);
  const weekStart = startOfWeekKey(req.query.get("week") || todayKey(ctx));
  const providers = db.providers.filter((p) => p.clinicId === clinicId && p.active);
  let providerId: number | null = null;
  if (ctx.user.role === "provider") providerId = ctx.user.providerId;
  else if (req.query.get("provider") && req.query.get("provider") !== "all") providerId = Number(req.query.get("provider"));
  else if (!req.query.get("provider")) providerId = providers[0]?.id ?? null;
  const shown = providerId == null ? providers : providers.filter((p) => p.id === providerId);

  const days: CalendarWeek["days"] = [];
  const blocks: CalendarWeek["blocks"] = [];
  const reserved: CalendarWeek["reserved"] = [];
  const leave: CalendarWeek["leave"] = [];
  for (let i = 0; i < 7; i += 1) {
    const key = addDaysKey(weekStart, i);
    const weekday = i + 1;
    const open = clinic.openDays.includes(weekday);
    if (!open && weekday > 5) continue;
    let booked = 0;
    let capacity = 0;
    for (const p of shown) {
      const minutes = rosteredMinutes(db, p, key);
      for (const a of appointmentsOn(db, p.id, key)) {
        if (a.status === "cancelled" || a.status === "late_cancelled") continue;
        booked += 1;
        blocks.push({
          id: a.id,
          day: key,
          startAt: a.startAt,
          endAt: a.endAt,
          label: serviceOf(db, a.serviceId).shortName,
          patientCode: patientCode(a.patientId),
          providerCode: p.code,
          status: a.status,
        });
      }
      // capacity in slots: what is booked plus the 20-minute slots still free
      if (minutes > 0) capacity += slotCount(freeIntervals(db, p, key));
      for (const l of leaveOn(db, p.id, key)) leave.push({ day: key, start: minutesToHm(l.start), end: minutesToHm(Math.min(l.end, 24 * 60 - 1)) });
    }
    capacity += booked;
    if (open && clinic.walkInSlots > 0) reserved.push({ day: key, start: clinic.walkInStart, end: clinic.walkInEnd });
    days.push({ date: key, open, booked, capacity });
  }
  const first = Math.floor(hmToMinutes(clinic.opens) / 60);
  const last = Math.ceil(hmToMinutes(clinic.closes) / 60);
  const week: CalendarWeek = {
    weekStart,
    clinicName: clinic.name,
    providerId,
    providers: providers.map((p) => ({ id: p.id, code: p.code })),
    days,
    hours: Array.from({ length: Math.max(1, last - first) }, (_, i) => first + i),
    blocks: blocks.sort((a, b) => (a.startAt < b.startAt ? -1 : 1)),
    reserved,
    leave,
  };
  return week;
};

const mySessions: Handler = (ctx, _p, req) => {
  requirePerm(ctx, "session:read", {}, "session", null);
  const providerId = ctx.user.providerId;
  if (!providerId) fail(422, "This account is not linked to a provider record.");
  const db = ctx.db;
  const provider = providerOf(db, providerId);
  const key = req.query.get("date") || todayKey(ctx);
  const day = rosterDay(db, provider, key);
  const appts = appointmentsOn(db, providerId, key).filter((a) => a.status !== "cancelled" && a.status !== "late_cancelled");
  const free = freeIntervals(db, provider, key).filter((iv) => iv.end - iv.start >= 20);
  const dayStart = fromDayKey(key).getTime();
  const rows: SessionsView["rows"] = [
    ...appts.map((a) => ({ kind: "appointment" as const, appointment: toView(db, a), canMarkAttended: a.status === "arrived" && new Date(a.startAt).getTime() <= ctx.nowMs })),
    ...free.map((iv) => ({ kind: "free" as const, startAt: new Date(dayStart + iv.start * MINUTE).toISOString(), endAt: new Date(dayStart + iv.end * MINUTE).toISOString() })),
  ].sort((a, b) => {
    const sa = a.kind === "appointment" ? a.appointment.startAt : a.startAt;
    const sb = b.kind === "appointment" ? b.appointment.startAt : b.startAt;
    return sa < sb ? -1 : 1;
  });
  const nowMin = key === todayKey(ctx) ? (ctx.nowMs - dayStart) / MINUTE : key < todayKey(ctx) ? 24 * 60 : 0;
  const view: SessionsView = {
    date: key,
    provider: { id: provider.id, code: provider.code, discipline: provider.discipline },
    hours: day ? { start: day.start, end: day.end } : null,
    stats: {
      booked: appts.length,
      seen: appts.filter((a) => a.status === "attended").length,
      freeSlots: slotCount(free.map((iv) => ({ start: Math.max(iv.start, nowMin), end: iv.end })).filter((iv) => iv.end > iv.start)),
    },
    rows,
  };
  return view;
};

/* ------------------------------------------------------------------ reference reads */

const listServices: Handler = (ctx, _p, req) => {
  const clinicId = clinicFor(ctx, req.query.get("clinic"));
  requirePerm(ctx, "calendar:read", { clinicId }, "service", null);
  const key = todayKey(ctx);
  return ctx.db.services
    .filter((s) => s.clinicId === clinicId)
    .map((s) => ({
      id: s.id,
      clinicId: s.clinicId,
      name: s.name,
      shortName: s.shortName,
      minutes: serviceMinutes(s, key),
      pending: s.durations.find((d) => d.from > key) ?? null,
      active: s.active,
      providerIds: s.providerIds,
      providerCodes: s.providerIds.map((id) => providerOf(ctx.db, id).code),
    }));
};

const listProviders: Handler = (ctx, _p, req) => {
  const requested = req.query.get("clinic");
  const clinicId = ctx.user.role === "administrator" && !requested ? null : clinicFor(ctx, requested);
  requirePerm(ctx, "calendar:read", { clinicId }, "provider", null);
  return ctx.db.providers
    .filter((p) => clinicId == null || p.clinicId === clinicId)
    .map((p) => ({
      ...p,
      accountName: ctx.db.users.find((u) => u.providerId === p.id && u.active)?.name ?? null,
      offers: ctx.db.services.filter((s) => s.providerIds.includes(p.id)).map((s) => s.id),
    }));
};

const listClinics: Handler = (ctx) =>
  ctx.db.clinics.map((c) => ({
    ...c,
    providerCount: ctx.db.providers.filter((p) => p.clinicId === c.id && p.active).length,
    userCount: ctx.db.users.filter((u) => u.clinicId === c.id).length,
  }));

const getSettings: Handler = (ctx) => ctx.db.settings;

export const DESK_ROUTES: [string, string, Handler][] = [
  ["GET", "/dashboard/today", getDashboard],
  ["GET", "/slots", getSlots],
  ["POST", "/appointments", createAppointment],
  ["GET", "/appointments/:id", getAppointmentById],
  ["GET", "/appointments/:id/history", getHistory],
  ["POST", "/appointments/:id/reschedule", reschedule],
  ["POST", "/appointments/:id/cancel", cancel],
  ["POST", "/appointments/:id/check-in", checkIn],
  ["POST", "/appointments/:id/outcome", recordOutcome],
  ["GET", "/patients", searchPatients],
  ["GET", "/patients/:id", getPatient],
  ["POST", "/patients", createPatient],
  ["GET", "/follow-ups", listFollowUps],
  ["POST", "/follow-ups/:id/close", closeFollowUp],
  ["GET", "/attendance", getAttendance],
  ["GET", "/reminders", listReminders],
  ["POST", "/reminders/requeue", requeueFailed],
  ["GET", "/calendar", getCalendar],
  ["GET", "/me/sessions", mySessions],
  ["GET", "/services", listServices],
  ["GET", "/providers", listProviders],
  ["GET", "/clinics", listClinics],
  ["GET", "/settings", getSettings],
];
