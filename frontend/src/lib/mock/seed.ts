/**
 * Builds the live mock schedule: two weeks back and six weeks ahead of today,
 * for every provider at the three clinics. Outcomes, reminders, follow-ups and
 * a short audit trail are generated with the same fixed random seed, so the
 * data is identical for everyone on the same day.
 */
import type { Appointment, AppointmentStatus, AuditEvent, FollowUp, HistoryEvent, Reminder, ScenarioAssumptions, ScenarioRun, Tone } from "../types";
import { DAY, HOUR, MINUTE, addDaysKey, at, dayKey, hmToMinutes, overlaps, weekdayOfKey } from "../time";
import { heldWindows, invalidate, mergeIntervals, rosterDay } from "./domain";
import { LIVE_PAST_DAYS, noShowProbability, pickService } from "./history";
import { CLINICS, DEFAULT_SETTINGS, PROVIDERS, ROSTERS, SEEDED_PATIENTS, SERVICES, USERS } from "./reference";
import { RANDOM_SEED, gamma2, hashString, intBetween, makeRng, pick, type Rng } from "./rng";
import { baselineStats, runModel } from "./scenario";
import { DB_VERSION, registerSeeder, type MockDB } from "./state";

const FUTURE_DAYS = 41;
const FIRST_APPOINTMENT_ID = 44001;
const CANCEL_REASONS = ["Patient request", "Unwell", "Transport problem", "Work commitment"];
const CLOSE_REASONS = ["Rebooked", "Rebooked", "Rebooked", "Patient declined", "No answer after two calls"];

function fillRate(offset: number): number {
  if (offset <= 0) return 0.84;
  if (offset <= 7) return 0.78;
  if (offset <= 14) return 0.62;
  if (offset <= 21) return 0.44;
  if (offset <= 28) return 0.3;
  if (offset <= 35) return 0.18;
  return 0.1;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface Draft {
  clinicId: number;
  providerId: number;
  serviceId: number;
  serviceName: string;
  start: number;
  end: number;
  bookedAt: number;
  bookedBy: number;
}

export function buildSeed(today: Date): MockDB {
  const anchorDay = dayKey(today);
  const nowMs = today.getTime();
  const rng = makeRng(RANDOM_SEED ^ hashString(`live:${anchorDay}`));

  const db: MockDB = {
    version: DB_VERSION,
    anchorDay,
    createdAt: today.toISOString(),
    seq: {
      appointment: 0,
      event: 0,
      reminder: 0,
      followUp: 0,
      audit: 0,
      leave: 0,
      user: USERS.length,
      scenario: 12,
      clinic: CLINICS.length,
      provider: PROVIDERS.length,
      service: SERVICES.length,
    },
    patientCount: SEEDED_PATIENTS,
    clinics: clone(CLINICS),
    services: clone(SERVICES),
    providers: clone(PROVIDERS),
    rosters: clone(ROSTERS),
    leave: [],
    appointments: [],
    events: [],
    reminders: [],
    followUps: [],
    users: clone(USERS),
    audit: [],
    settings: { ...DEFAULT_SETTINGS },
    scenarios: [],
    demo: { raceNextBooking: false },
  };

  const receptionBy = (clinicId: number, r: Rng): number => {
    const staff = db.users.filter((u) => u.clinicId === clinicId && u.role === "reception" && u.active);
    if (clinicId === 1 && r() < 0.4) return 1; // Dana Whitfield does most of the Woy Woy bookings
    return pick(r, staff).id;
  };
  const providerAccount = (providerId: number) => db.users.find((u) => u.providerId === providerId)?.id;

  /* ---------------------------------------------------------------- drafts */
  const drafts: Draft[] = [];
  for (let offset = -LIVE_PAST_DAYS; offset <= FUTURE_DAYS; offset += 1) {
    const key = addDaysKey(anchorDay, offset);
    const fill = fillRate(offset);
    for (const provider of db.providers) {
      const day = rosterDay(db, provider, key);
      if (!day) continue;
      const s = hmToMinutes(day.start);
      const e = hmToMinutes(day.end);
      const holds = mergeIntervals(heldWindows(db, provider, day));
      let cursor = s;
      while (cursor < e) {
        const hold = holds.find((h) => cursor >= h.start && cursor < h.end);
        if (hold) {
          cursor = hold.end;
          continue;
        }
        const svc = pickService(rng, provider.discipline);
        const end = cursor + svc.minutes;
        if (end > e) break;
        const clash = holds.find((h) => overlaps(cursor, end, h.start, h.end));
        if (clash) {
          cursor = clash.end;
          continue;
        }
        if (rng() > fill) {
          cursor = end;
          continue;
        }
        const service = db.services.find((sv) => sv.clinicId === provider.clinicId && sv.name === svc.name)!;
        const start = at(key, "00:00").getTime() + cursor * MINUTE;
        const finish = start + svc.minutes * MINUTE;

        let bookedAt: number;
        if (start < nowMs) {
          const lead = Math.floor(gamma2(rng, 7));
          bookedAt = lead === 0 ? start - intBetween(rng, 30, 300) * MINUTE : start - lead * DAY - intBetween(rng, 0, 8) * HOUR;
          bookedAt = Math.min(bookedAt, nowMs - MINUTE, start - MINUTE);
        } else {
          const daysAgo = Math.floor(gamma2(rng, 4));
          bookedAt = nowMs - daysAgo * DAY - intBetween(rng, 5, 600) * MINUTE;
          bookedAt = Math.max(bookedAt, start - 90 * DAY);
        }
        drafts.push({
          clinicId: provider.clinicId,
          providerId: provider.id,
          serviceId: service.id,
          serviceName: service.name,
          start,
          end: finish,
          bookedAt,
          bookedBy: receptionBy(provider.clinicId, rng),
        });
        cursor = end;
      }
    }
  }
  drafts.sort((a, b) => a.bookedAt - b.bookedAt);

  /* ---------------------------------------------------------------- records */
  const event = (appointmentId: number, atMs: number, byUserId: number | null, label: string, tone: Tone, detail?: string): void => {
    const e: HistoryEvent = { id: ++db.seq.event, appointmentId, at: new Date(atMs).toISOString(), byUserId, label, tone };
    if (detail) e.detail = detail;
    db.events.push(e);
  };
  const prompt = db.settings.noShowPromptMinutes * MINUTE;

  drafts.forEach((d, i) => {
    const id = FIRST_APPOINTMENT_ID + i;
    const startDate = new Date(d.start);
    const key = dayKey(startDate);
    const lead = Math.max(0, Math.floor((d.start - d.bookedAt) / DAY));
    const appt: Appointment = {
      id,
      clinicId: d.clinicId,
      serviceId: d.serviceId,
      providerId: d.providerId,
      patientId: intBetween(rng, 1, SEEDED_PATIENTS),
      startAt: startDate.toISOString(),
      endAt: new Date(d.end).toISOString(),
      bookedAt: new Date(d.bookedAt).toISOString(),
      bookedBy: d.bookedBy,
      status: "booked",
    };

    // Reminder decision at booking time.
    let reminder: Reminder | null = null;
    if (rng() < 0.9) {
      const sendAt = d.start - db.settings.reminderHours * HOUR;
      const channel = rng() < 0.72 ? "sms" : "email";
      if (sendAt >= d.bookedAt) {
        const status = sendAt <= nowMs ? (rng() < 0.97 ? "sent" : "failed") : "queued";
        reminder = {
          id: ++db.seq.reminder,
          appointmentId: id,
          channel,
          createdAt: appt.bookedAt,
          sendAt: new Date(sendAt).toISOString(),
          status,
          attempts: status === "queued" ? 0 : 1,
        };
        if (status !== "queued") reminder.changedAt = reminder.sendAt;
      } else {
        reminder = { id: ++db.seq.reminder, appointmentId: id, channel, createdAt: appt.bookedAt, sendAt: new Date(sendAt).toISOString(), status: "skipped", attempts: 0 };
      }
      db.reminders.push(reminder);
    }

    const reminded = reminder?.status === "sent";
    const pNoShow = noShowProbability(lead, reminded, startDate.getHours(), weekdayOfKey(key), d.serviceName);
    const reception = receptionBy(d.clinicId, rng);
    let status = "booked" as AppointmentStatus;
    let statusAt = 0;

    const cancelAt = (target: number): [AppointmentStatus, number] => {
      const when = Math.max(d.bookedAt + MINUTE, target);
      appt.cancelReason = pick(rng, CANCEL_REASONS);
      return [d.start - when >= db.settings.lateCancelHours * HOUR ? "cancelled" : "late_cancelled", when];
    };

    if (d.end + 10 * MINUTE <= nowMs) {
      const roll = rng();
      if (key === anchorDay && roll < 0.04) {
        status = "booked"; // finished but no outcome recorded yet: shows on the attendance list
      } else if (roll < 0.03) {
        [status, statusAt] = cancelAt(d.start - (24 + intBetween(rng, 0, 72)) * HOUR);
      } else if (roll < 0.095) {
        [status, statusAt] = cancelAt(d.start - intBetween(rng, 1, 23) * HOUR);
      } else if (roll < 0.095 + pNoShow) {
        status = "no_show";
        statusAt = Math.min(nowMs - MINUTE, d.start + prompt + intBetween(rng, 0, 45) * MINUTE);
      } else {
        status = "attended";
        appt.arrivedAt = new Date(d.start - intBetween(rng, 0, 15) * MINUTE).toISOString();
        appt.seenAt = new Date(d.start + Math.round(gamma2(rng, 3.7) * 60) * 1000).toISOString();
        statusAt = Math.min(nowMs - MINUTE, d.end + intBetween(rng, 0, 10) * MINUTE);
      }
    } else if (d.start <= nowMs) {
      if (rng() < 0.75) {
        status = "arrived";
        appt.arrivedAt = new Date(d.start - intBetween(rng, 0, 12) * MINUTE).toISOString();
      }
    } else if (d.start - nowMs <= 20 * MINUTE) {
      if (rng() < 0.35) {
        status = "arrived";
        appt.arrivedAt = new Date(Math.max(d.start - 25 * MINUTE, nowMs - intBetween(rng, 0, 10) * MINUTE)).toISOString();
      }
    } else if (rng() < 0.025) {
      [status, statusAt] = cancelAt(d.bookedAt + rng() * Math.max(MINUTE, nowMs - d.bookedAt));
    }

    appt.status = status;
    if (appt.arrivedAt) event(id, new Date(appt.arrivedAt).getTime(), reception, "Checked in", "teal");
    if (status === "attended") {
      event(id, statusAt, providerAccount(d.providerId) ?? reception, "Marked attended", "teal");
    } else if (status === "no_show") {
      event(id, statusAt, reception, "No-show recorded", "red");
    } else if (status === "cancelled" || status === "late_cancelled") {
      event(id, statusAt, reception, status === "cancelled" ? "Cancelled" : "Late cancelled", status === "cancelled" ? "grey" : "amber", appt.cancelReason);
      if (reminder && reminder.status === "queued" && new Date(reminder.sendAt).getTime() > statusAt) {
        reminder.status = "withdrawn";
        reminder.changedAt = new Date(statusAt).toISOString();
      }
    }
    if (statusAt) {
      appt.statusAt = new Date(statusAt).toISOString();
      appt.statusBy = status === "attended" ? (providerAccount(d.providerId) ?? reception) : reception;
    }

    // Follow-ups: every no-show and late cancellation, and some cancellations.
    const needsFollowUp = status === "no_show" || status === "late_cancelled" || (status === "cancelled" && rng() < 0.3);
    if (needsFollowUp && statusAt) {
      const f: FollowUp = { id: ++db.seq.followUp, appointmentId: id, clinicId: d.clinicId, reason: status as FollowUp["reason"], addedAt: new Date(statusAt).toISOString() };
      if (statusAt < nowMs - 20 * HOUR && rng() < 0.9) {
        f.closedAt = new Date(Math.min(nowMs - MINUTE, statusAt + intBetween(rng, 1, 20) * HOUR)).toISOString();
        f.closeReason = pick(rng, CLOSE_REASONS);
        f.closedBy = reception;
      }
      db.followUps.push(f);
    }

    db.appointments.push(appt);
  });
  db.seq.appointment = FIRST_APPOINTMENT_ID + drafts.length - 1;
  invalidate(db);

  seedAudit(db, rng, nowMs);
  seedScenarios(db, nowMs);
  return db;
}

function seedAudit(db: MockDB, rng: Rng, nowMs: number): void {
  const out: Omit<AuditEvent, "id">[] = [];
  const iso = (ms: number) => new Date(ms).toISOString();
  const since = nowMs - 36 * HOUR;

  for (const a of db.appointments) {
    const booked = new Date(a.bookedAt).getTime();
    if (booked >= since && booked <= nowMs)
      out.push({ at: a.bookedAt, userId: a.bookedBy, action: "appointment:create", entity: "appointment", entityId: String(a.id), outcome: "allowed", clinicId: a.clinicId });
  }
  for (const e of db.events) {
    const t = new Date(e.at).getTime();
    if (t >= since && t <= nowMs) {
      const appt = db.appointments.find((a) => a.id === e.appointmentId)!;
      const action = e.label === "Cancelled" || e.label === "Late cancelled" ? "appointment:update" : "attendance:record";
      out.push({
        at: e.at,
        userId: e.byUserId,
        action,
        entity: "appointment",
        entityId: String(e.appointmentId),
        outcome: "allowed",
        clinicId: appt.clinicId,
        detail: { change: e.label },
      });
    }
  }

  const today = dayKey(new Date(nowMs));
  const yesterday = addDaysKey(today, -1);
  const morning = (key: string, hm: string) => at(key, hm).getTime();
  for (let back = 0; back < 3; back += 1) {
    const key = addDaysKey(today, -back);
    for (const userId of [1, 2, 3, 4, 7]) {
      const t = morning(key, "08:00") + intBetween(rng, 0, 50) * MINUTE;
      if (t <= nowMs) out.push({ at: iso(t), userId, action: "auth:sign_in", entity: "session", entityId: null, outcome: "allowed", clinicId: db.users[userId - 1].clinicId });
    }
  }

  const gosford = db.appointments.find((a) => a.clinicId === 2 && a.status === "booked" && new Date(a.startAt).getTime() > nowMs);
  const fixed: Omit<AuditEvent, "id">[] = [
    {
      at: iso(morning(yesterday, "09:30")),
      userId: 2,
      action: "roster:manage",
      entity: "provider",
      entityId: "prov 01",
      outcome: "allowed",
      clinicId: 1,
      detail: { change: "Weekly pattern reviewed" },
    },
    {
      at: iso(morning(yesterday, "09:52")),
      userId: 4,
      action: "analytics:read",
      entity: "kpis",
      entityId: "clinic 2",
      outcome: "denied",
      clinicId: 2,
      detail: { reason: "role or clinic scope" },
    },
    {
      at: iso(morning(addDaysKey(today, -2), "08:14")),
      userId: 6,
      action: "auth:sign_in",
      entity: "session",
      entityId: null,
      outcome: "denied",
      clinicId: 2,
      detail: { reason: "account disabled" },
    },
    {
      at: iso(morning(addDaysKey(today, -1), "16:20")),
      userId: 7,
      action: "settings:update",
      entity: "settings",
      entityId: "reminderHours",
      outcome: "allowed",
      clinicId: null,
      detail: { key: "reminderHours", from: "24", to: "48" },
    },
    {
      at: iso(morning(addDaysKey(today, -5), "11:05")),
      userId: 7,
      action: "settings:update",
      entity: "settings",
      entityId: "bookingWindowWeeks",
      outcome: "allowed",
      clinicId: null,
      detail: { key: "bookingWindowWeeks", from: "8", to: "12" },
    },
  ];
  if (gosford) {
    fixed.push(
      {
        at: iso(morning(yesterday, "10:41")),
        userId: 1,
        action: "appointment:read",
        entity: "appointment",
        entityId: String(gosford.id),
        outcome: "denied",
        clinicId: 2,
        detail: { reason: "role or clinic scope" },
      },
      {
        at: iso(morning(yesterday, "10:41") + 20_000),
        userId: 1,
        action: "appointment:update",
        entity: "appointment",
        entityId: String(gosford.id),
        outcome: "denied",
        clinicId: 2,
        detail: { reason: "role or clinic scope" },
      },
    );
  }
  out.push(...fixed.filter((e) => new Date(e.at).getTime() <= nowMs));
  out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  db.audit = out.map((e) => ({ ...e, id: ++db.seq.audit }));
}

function seedScenarios(db: MockDB, nowMs: number): void {
  const stats = baselineStats(db);
  const base = stats.assumptions;
  const runs: { n: number; daysAgo: number; hm: string; a: Partial<ScenarioAssumptions> }[] = [
    { n: 9, daysAgo: 9, hm: "09:12", a: { reviewMinutes: 15 } },
    { n: 10, daysAgo: 6, hm: "16:40", a: { overbooking: true } },
    { n: 11, daysAgo: 3, hm: "10:15", a: { reminderCoverage: 0.8 } },
    { n: 12, daysAgo: 1, hm: "14:02", a: { reminderCoverage: 0.95, reviewMinutes: 15, walkInSlots: 3 } },
  ];
  const today = dayKey(new Date(nowMs));
  db.scenarios = runs.map(({ n, daysAgo, hm, a }) => {
    const assumptions = { ...base, ...a };
    const run: ScenarioRun = {
      id: n,
      number: n,
      createdAt: at(addDaysKey(today, -daysAgo), hm).toISOString(),
      createdBy: 2,
      assumptions,
      baselineAssumptions: base,
      baseline: stats.metrics,
      result: runModel(stats, assumptions),
      baselinePeriod: stats.periodLabel,
      data: "Synthetic, fixed random seed",
    };
    return run;
  });
  db.seq.scenario = 12;
}

registerSeeder(buildSeed);
