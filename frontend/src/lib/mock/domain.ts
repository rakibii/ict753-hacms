/**
 * Scheduling rules shared by the mock API handlers: rosters, free slots,
 * the no-overlap check and the read models returned to the interface.
 */
import type { Appointment, AppointmentStatus, AppointmentView, HistoryItem, Provider, RosterDay, Service, SlotView } from "../types";
import { CHANNEL_LABEL } from "../format";
import { DAY, MINUTE, at, dayKey, fromDayKey, hmToMinutes, minutesOfDay, overlaps, weekdayOfKey } from "../time";
import type { MockDB } from "./state";
import { patientCode } from "./reference";

/** Statuses that hold a provider's time. Matches the exclusion constraint's WHERE clause. */
export const ACTIVE_STATUSES: AppointmentStatus[] = ["booked", "arrived", "attended"];

export function isActive(a: Appointment): boolean {
  return ACTIVE_STATUSES.includes(a.status);
}

/* ------------------------------------------------------------------ indexes */

interface Index {
  remindersByAppt: Map<number, MockDB["reminders"][number]>;
  apptsByProviderDay: Map<string, Appointment[]>;
  apptById: Map<number, Appointment>;
}

const indexes = new WeakMap<MockDB, Index>();

function index(db: MockDB): Index {
  let idx = indexes.get(db);
  if (!idx) {
    idx = { remindersByAppt: new Map(), apptsByProviderDay: new Map(), apptById: new Map() };
    for (const r of db.reminders) idx.remindersByAppt.set(r.appointmentId, r);
    for (const a of db.appointments) {
      idx.apptById.set(a.id, a);
      const key = `${a.providerId}|${dayKey(new Date(a.startAt))}`;
      const list = idx.apptsByProviderDay.get(key);
      if (list) list.push(a);
      else idx.apptsByProviderDay.set(key, [a]);
    }
    indexes.set(db, idx);
  }
  return idx;
}

/** Call after changing appointments or reminders in a working copy. */
export function invalidate(db: MockDB): void {
  indexes.delete(db);
}

export function getAppointment(db: MockDB, id: number): Appointment | undefined {
  return index(db).apptById.get(id);
}

export function reminderFor(db: MockDB, appointmentId: number) {
  return index(db).remindersByAppt.get(appointmentId);
}

export function appointmentsOn(db: MockDB, providerId: number, key: string): Appointment[] {
  return index(db).apptsByProviderDay.get(`${providerId}|${key}`) ?? [];
}

/* ------------------------------------------------------------------ lookups */

export const clinicOf = (db: MockDB, id: number) => db.clinics.find((c) => c.id === id)!;
export const providerOf = (db: MockDB, id: number) => db.providers.find((p) => p.id === id)!;
export const serviceOf = (db: MockDB, id: number) => db.services.find((s) => s.id === id)!;
export const userOf = (db: MockDB, id: number | null | undefined) => (id == null ? undefined : db.users.find((u) => u.id === id));

export function userName(db: MockDB, id: number | null | undefined): string {
  if (id == null) return "System";
  return userOf(db, id)?.name ?? "Unknown user";
}

/** The service length that applies to bookings on the given day. */
export function serviceMinutes(service: Service, key: string): number {
  let minutes = service.durations[0].minutes;
  for (const d of service.durations) if (d.from <= key) minutes = d.minutes;
  return minutes;
}

export function pendingDuration(service: Service, key: string) {
  return service.durations.find((d) => d.from > key) ?? null;
}

/** The provider's session for the day, or null when not rostered or the clinic is closed. */
export function rosterDay(db: MockDB, provider: Provider, key: string): RosterDay | null {
  const weekday = weekdayOfKey(key);
  const clinic = clinicOf(db, provider.clinicId);
  if (!clinic.openDays.includes(weekday) || !provider.active) return null;
  return db.rosters.find((r) => r.providerId === provider.id)?.days.find((d) => d.weekday === weekday) ?? null;
}

/** Breaks and the walk-in hold, in minutes of the day. Advance bookings cannot use them. */
export function heldWindows(db: MockDB, provider: Provider, day: RosterDay): { start: number; end: number; kind: "break" | "reserved" }[] {
  const out: { start: number; end: number; kind: "break" | "reserved" }[] = [];
  if (day.breakStart && day.breakEnd) out.push({ start: hmToMinutes(day.breakStart), end: hmToMinutes(day.breakEnd), kind: "break" });
  const clinic = clinicOf(db, provider.clinicId);
  if (clinic.walkInSlots > 0) out.push({ start: hmToMinutes(clinic.walkInStart), end: hmToMinutes(clinic.walkInEnd), kind: "reserved" });
  return out;
}

/** Leave periods (pending or applied) that touch the day, in minutes of the day. */
export function leaveOn(db: MockDB, providerId: number, key: string): { start: number; end: number }[] {
  const dayStart = fromDayKey(key).getTime();
  const dayEnd = dayStart + DAY;
  return db.leave
    .filter((l) => l.providerId === providerId)
    .map((l) => ({ s: new Date(l.startAt).getTime(), e: new Date(l.endAt).getTime() }))
    .filter(({ s, e }) => s < dayEnd && e > dayStart)
    .map(({ s, e }) => ({ start: Math.max(0, Math.round((s - dayStart) / MINUTE)), end: Math.min(24 * 60, Math.round((e - dayStart) / MINUTE)) }));
}

export function rosteredMinutes(db: MockDB, provider: Provider, key: string): number {
  const day = rosterDay(db, provider, key);
  if (!day) return 0;
  let total = hmToMinutes(day.end) - hmToMinutes(day.start);
  const s = hmToMinutes(day.start);
  const e = hmToMinutes(day.end);
  // Overlapping holds (a break inside the walk-in hour) are counted once.
  const held = mergeIntervals(
    heldWindows(db, provider, day)
      .map((w) => ({ start: Math.max(s, w.start), end: Math.min(e, w.end) }))
      .filter((w) => w.end > w.start),
  );
  for (const w of held) total -= w.end - w.start;
  for (const l of leaveOn(db, provider.id, key)) total -= Math.max(0, Math.min(e, l.end) - Math.max(s, l.start));
  return Math.max(0, total);
}

export function mergeIntervals(list: { start: number; end: number }[]): { start: number; end: number }[] {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else out.push({ ...iv });
  }
  return out;
}

/** An overlapping active appointment for the provider, if any: the exclusion constraint. */
export function findOverlap(db: MockDB, providerId: number, startMs: number, endMs: number, excludeId?: number): Appointment | undefined {
  const key = dayKey(new Date(startMs));
  return appointmentsOn(db, providerId, key).find((a) => a.id !== excludeId && isActive(a) && overlaps(startMs, endMs, new Date(a.startAt).getTime(), new Date(a.endAt).getTime()));
}

/* ------------------------------------------------------------------ slots */

export interface SlotContext {
  nowMs: number;
  bookingWindowWeeks: number;
  excludeId?: number;
}

/**
 * Bookable start times for one provider, service and day. A fixed grid stepped
 * by the service length is shown, with taken grid times greyed out, plus any
 * free start times that pack in after existing appointments.
 */
export function slotsFor(db: MockDB, providerId: number, serviceId: number, key: string, ctx: SlotContext): { rostered: boolean; duration: number; slots: SlotView[] } {
  const provider = providerOf(db, providerId);
  const service = serviceOf(db, serviceId);
  const duration = serviceMinutes(service, key);
  const day = rosterDay(db, provider, key);
  if (!day) return { rostered: false, duration, slots: [] };

  const s = hmToMinutes(day.start);
  const e = hmToMinutes(day.end);
  const held = heldWindows(db, provider, day);
  const leave = leaveOn(db, providerId, key);
  const busy = appointmentsOn(db, providerId, key)
    .filter((a) => a.id !== ctx.excludeId && isActive(a))
    .map((a) => ({ start: minutesOfDay(new Date(a.startAt)), end: minutesOfDay(new Date(a.endAt)) }));

  const dayStartMs = fromDayKey(key).getTime();
  const windowEndMs = ctx.nowMs + ctx.bookingWindowWeeks * 7 * DAY;
  const toIso = (m: number) => new Date(dayStartMs + m * MINUTE).toISOString();
  const nowMin = dayKey(new Date(ctx.nowMs)) === key ? minutesOfDay(new Date(ctx.nowMs)) : key < dayKey(new Date(ctx.nowMs)) ? 24 * 60 : -1;
  const beyondWindow = dayStartMs > windowEndMs;

  const reasonAt = (m: number): SlotView["reason"] | undefined => {
    if (beyondWindow) return "window";
    if (m < nowMin) return "past";
    if (leave.some((l) => overlaps(m, m + duration, l.start, l.end))) return "leave";
    if (busy.some((b) => overlaps(m, m + duration, b.start, b.end))) return "taken";
    return undefined;
  };

  const grid: number[] = [];
  let cursor = s;
  while (cursor + duration <= e) {
    const blocking = held.find((w) => overlaps(cursor, cursor + duration, w.start, w.end));
    if (blocking) {
      cursor = Math.max(cursor + 5, blocking.end);
      continue;
    }
    grid.push(cursor);
    cursor += duration;
  }

  const result = new Map<number, SlotView>();
  for (const m of grid) {
    const reason = reasonAt(m);
    if (reason === "past") continue;
    result.set(m, { startAt: toIso(m), endAt: toIso(m + duration), available: !reason, reason });
  }

  // Free start times that pack in after an appointment ends or a hold finishes.
  const anchors = [...busy.map((b) => b.end), ...held.map((w) => w.end), ...leave.map((l) => l.end)].filter((m) => m >= s && m < e);
  const availableGrid = () => [...result.entries()].filter(([, v]) => v.available).map(([m]) => m);
  for (const start of anchors.sort((a, b) => a - b)) {
    let m = start;
    while (m + duration <= e) {
      if (held.some((w) => overlaps(m, m + duration, w.start, w.end)) || reasonAt(m)) break;
      if (!availableGrid().some((g) => overlaps(m, m + duration, g, g + duration))) {
        result.set(m, { startAt: toIso(m), endAt: toIso(m + duration), available: true });
      }
      m += duration;
    }
  }

  const slots = [...result.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  return { rostered: true, duration, slots };
}

/** Why a requested time cannot be booked (422), or null when it is a valid slot. */
export function slotProblem(db: MockDB, providerId: number, serviceId: number, startAt: Date, ctx: SlotContext): string | null {
  const provider = providerOf(db, providerId);
  const service = serviceOf(db, serviceId);
  const key = dayKey(startAt);
  const duration = serviceMinutes(service, key);
  if (!provider.active) return `${provider.code} is not active.`;
  if (!service.active) return `${service.name} is not offered at the moment.`;
  if (!service.providerIds.includes(providerId)) return `${provider.code} does not offer ${service.name}.`;
  if (startAt.getTime() < ctx.nowMs) return "That time has already passed.";
  if (startAt.getTime() > ctx.nowMs + ctx.bookingWindowWeeks * 7 * DAY) return `That date is past the ${ctx.bookingWindowWeeks}-week booking window.`;
  const day = rosterDay(db, provider, key);
  if (!day) return `${provider.code} is not rostered on that day.`;
  const m = minutesOfDay(startAt);
  if (m < hmToMinutes(day.start) || m + duration > hmToMinutes(day.end)) return `That time falls outside ${provider.code}'s roster.`;
  const hold = heldWindows(db, provider, day).find((w) => overlaps(m, m + duration, w.start, w.end));
  if (hold) return hold.kind === "break" ? `That time overlaps ${provider.code}'s break.` : "That time is held for walk-ins and cannot be booked ahead.";
  if (leaveOn(db, providerId, key).some((l) => overlaps(m, m + duration, l.start, l.end))) return `${provider.code} is on leave at that time.`;
  return null;
}

/* ------------------------------------------------------------------ views */

export function toView(db: MockDB, a: Appointment): AppointmentView {
  const clinic = clinicOf(db, a.clinicId);
  const service = serviceOf(db, a.serviceId);
  const provider = providerOf(db, a.providerId);
  const reminder = reminderFor(db, a.id);
  return {
    id: a.id,
    clinicId: a.clinicId,
    clinicName: clinic.name,
    clinicShort: clinic.shortName,
    serviceId: a.serviceId,
    serviceName: service.name,
    serviceShort: service.shortName,
    durationMinutes: Math.round((new Date(a.endAt).getTime() - new Date(a.startAt).getTime()) / MINUTE),
    providerId: a.providerId,
    providerCode: provider.code,
    providerDiscipline: provider.discipline,
    patientId: a.patientId,
    patientCode: patientCode(a.patientId),
    startAt: a.startAt,
    endAt: a.endAt,
    bookedAt: a.bookedAt,
    bookedByName: userName(db, a.bookedBy),
    status: a.status,
    arrivedAt: a.arrivedAt ?? null,
    seenAt: a.seenAt ?? null,
    cancelReason: a.cancelReason ?? null,
    note: a.note ?? null,
    reminder: reminder ? { channel: reminder.channel, status: reminder.status, sendAt: reminder.sendAt } : null,
  };
}

/** Append-only status history, newest first. Booking and reminder entries are derived from their records. */
export function historyFor(db: MockDB, a: Appointment): HistoryItem[] {
  const items: HistoryItem[] = [{ at: a.bookedAt, label: "Booked", by: userName(db, a.bookedBy), tone: "teal" }];
  const r = reminderFor(db, a.id);
  if (r) {
    const ch = CHANNEL_LABEL[r.channel];
    if (r.status === "skipped") {
      items.push({ at: r.createdAt, label: `Reminder skipped (${ch})`, by: "System", tone: "amber", detail: "Under 48 hours away when booked" });
    } else {
      items.push({ at: r.createdAt, label: `Reminder queued (${ch})`, by: "System", tone: "grey" });
      if (r.status === "sent") items.push({ at: r.changedAt ?? r.sendAt, label: `Reminder sent (${ch})`, by: "System", tone: "grey" });
      if (r.status === "failed") items.push({ at: r.changedAt ?? r.sendAt, label: `Reminder failed (${ch})`, by: "System", tone: "red" });
      if (r.status === "withdrawn") items.push({ at: r.changedAt ?? r.createdAt, label: `Reminder withdrawn (${ch})`, by: "System", tone: "grey" });
    }
  }
  for (const e of db.events) {
    if (e.appointmentId === a.id) items.push({ at: e.at, label: e.label, by: userName(db, e.byUserId), tone: e.tone, detail: e.detail });
  }
  return items.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
}

export function dayBounds(key: string): { start: number; end: number } {
  const start = fromDayKey(key).getTime();
  return { start, end: start + DAY };
}

export function isoAt(key: string, hm: string): string {
  return at(key, hm).toISOString();
}

/**
 * Unbooked time in a provider's day, in minutes of the day: the session less
 * holds, leave and appointments in the given statuses.
 */
export function freeIntervals(
  db: MockDB,
  provider: Provider,
  key: string,
  busyStatuses: AppointmentStatus[] = ["booked", "arrived", "attended", "no_show"],
): { start: number; end: number }[] {
  const day = rosterDay(db, provider, key);
  if (!day) return [];
  const blocked = mergeIntervals([
    ...heldWindows(db, provider, day),
    ...leaveOn(db, provider.id, key),
    ...appointmentsOn(db, provider.id, key)
      .filter((a) => busyStatuses.includes(a.status))
      .map((a) => ({ start: minutesOfDay(new Date(a.startAt)), end: minutesOfDay(new Date(a.endAt)) })),
  ]);
  const out: { start: number; end: number }[] = [];
  let cursor = hmToMinutes(day.start);
  const end = hmToMinutes(day.end);
  for (const b of blocked) {
    if (b.end <= cursor) continue;
    if (b.start >= end) break;
    if (b.start > cursor) out.push({ start: cursor, end: Math.min(b.start, end) });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < end) out.push({ start: cursor, end });
  return out;
}

/** Number of standard 20-minute slots that fit in the intervals. */
export function slotCount(intervals: { start: number; end: number }[], slotMinutes = 20): number {
  return intervals.reduce((n, iv) => n + Math.floor((iv.end - iv.start) / slotMinutes), 0);
}

const memos = new WeakMap<MockDB, Map<string, unknown>>();

/** Cache a derived value for as long as this exact database version lives. */
export function memo<T>(db: MockDB, key: string, fn: () => T): T {
  let m = memos.get(db);
  if (!m) {
    m = new Map();
    memos.set(db, m);
  }
  if (!m.has(key)) m.set(key, fn());
  return m.get(key) as T;
}
