/**
 * Business rules of the mock API, checked against the acceptance scenarios.
 * The FastAPI service must pass the same checks (backend/tests mirrors several).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "@/lib/mock/server";
import { _resetCacheForTests, loadDb } from "@/lib/mock/state";
import { DEMO_PASSWORD } from "@/lib/mock/reference";
import { LEAD_BANDS } from "@/lib/format";
import { HOUR, MINUTE, dayKey, setNow } from "@/lib/time";
import type { AppointmentView, BookingResult, BreakdownResponse, KpiResponse, LeaveConflicts, LeaveResult, LoginResult, ScenarioRun, SlotsResponse } from "@/lib/types";

// Tuesday 8 December 2026, 09:12 local time: the day on the designs.
const NOW = new Date(2026, 11, 8, 9, 12);

type Body = Record<string, unknown>;
const call = (method: string, path: string, token: string | null, body?: Body) => handle({ method, path, body, token });

function signIn(email: string): string {
  const res = call("POST", "/auth/login", null, { email, password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  return (res.body as { token: string }).token;
}

const DANA = "dana.whitfield@example.test"; // reception, Woy Woy
const MARCUS = "m.lenihan@example.test"; // clinic manager, Woy Woy
const AYLIN = "a.serrano@example.test"; // provider 01, Woy Woy
const TOMAS = "t.ferreira@example.test"; // reception, Gosford
const PRIYA = "p.nandakumar@example.test"; // administrator

function firstFreeSlot(token: string, providerId: number, serviceId: number, date: string) {
  const res = call("GET", `/slots?service=${serviceId}&provider=${providerId}&date=${date}`, token);
  expect(res.status).toBe(200);
  const slot = (res.body as SlotsResponse).slots.find((s) => s.available);
  expect(slot).toBeDefined();
  return slot!;
}

function anyFreeSlot(token: string, providerIds: number[], serviceId: number, date: string) {
  for (const providerId of providerIds) {
    const res = call("GET", `/slots?service=${serviceId}&provider=${providerId}&date=${date}`, token);
    const slot = (res.body as SlotsResponse).slots.find((s) => s.available);
    if (slot) return { providerId, slot };
  }
  throw new Error(`no free slot on ${date}`);
}

beforeEach(() => {
  setNow(NOW);
  _resetCacheForTests();
});

describe("seed data", () => {
  it("never holds two overlapping active appointments for one provider", () => {
    const db = loadDb();
    expect(db.appointments.length).toBeGreaterThan(2000);
    const active = db.appointments.filter((a) => ["booked", "arrived", "attended"].includes(a.status));
    const byProvider = new Map<number, typeof active>();
    for (const a of active) byProvider.set(a.providerId, [...(byProvider.get(a.providerId) ?? []), a]);
    for (const list of byProvider.values()) {
      const sorted = [...list].sort((x, y) => (x.startAt < y.startAt ? -1 : 1));
      for (let i = 1; i < sorted.length; i += 1) expect(sorted[i].startAt >= sorted[i - 1].endAt).toBe(true);
    }
  });

  it("is reproducible for the same day", () => {
    const first = loadDb()
      .appointments.slice(0, 50)
      .map((a) => `${a.id}|${a.startAt}|${a.status}`);
    _resetCacheForTests();
    const second = loadDb()
      .appointments.slice(0, 50)
      .map((a) => `${a.id}|${a.startAt}|${a.status}`);
    expect(second).toEqual(first);
  });
});

describe("sign-in", () => {
  it("rejects a wrong password with a message that does not reveal the account", () => {
    const res = call("POST", "/auth/login", null, { email: DANA, password: "wrong" });
    expect(res.status).toBe(401);
    const unknown = call("POST", "/auth/login", null, { email: "nobody@example.test", password: "wrong" });
    expect((unknown.body as Body).detail).toBe((res.body as Body).detail);
  });

  it("locks an account after five failed sign-ins", () => {
    for (let i = 0; i < 5; i += 1) call("POST", "/auth/login", null, { email: DANA, password: "wrong" });
    const res = call("POST", "/auth/login", null, { email: DANA, password: DEMO_PASSWORD });
    expect(res.status).toBe(401);
    expect(String((res.body as Body).detail)).toMatch(/locked/);
  });

  it("returns 401 after the idle sign-out period", () => {
    const token = signIn(DANA);
    expect(call("GET", "/me", token).status).toBe(200);
    setNow(new Date(NOW.getTime() + 31 * MINUTE));
    expect(call("GET", "/me", token).status).toBe(401);
  });

  it("rejects a disabled account", () => {
    expect(call("POST", "/auth/login", null, { email: "r.calderwood@example.test", password: DEMO_PASSWORD }).status).toBe(401);
  });
});

describe("scenario 1: booking and double-booking", () => {
  it("books a free slot, then rejects a duplicate without writing anything", () => {
    const token = signIn(DANA);
    const slot = firstFreeSlot(token, 1, 2, "2026-12-14");
    const body = { patientCode: "PT-00142", serviceId: 2, providerId: 1, startAt: slot.startAt, queueReminder: true };

    const first = call("POST", "/appointments", token, body);
    expect(first.status).toBe(201);
    const booked = first.body as BookingResult;
    expect(booked.appointment.status).toBe("booked");
    expect(booked.reminder.status).toBe("queued");

    const before = loadDb().appointments.length;
    const second = call("POST", "/appointments", token, { ...body, patientCode: "PT-00871" });
    expect(second.status).toBe(409);
    expect(String((second.body as Body).detail)).toMatch(/already has an appointment/);
    expect(loadDb().appointments.length).toBe(before);
    expect(loadDb().audit.at(-1)).toMatchObject({ action: "appointment:create", outcome: "denied" });
  });

  it("skips the reminder when the appointment is under 48 hours away", () => {
    const token = signIn(DANA);
    const { providerId, slot } = anyFreeSlot(token, [1, 3, 4], 2, "2026-12-09");
    const res = call("POST", "/appointments", token, { patientCode: "PT-00142", serviceId: 2, providerId, startAt: slot.startAt, queueReminder: true });
    expect(res.status).toBe(201);
    expect((res.body as BookingResult).reminder.status).toBe("skipped");
  });

  it("loses a simulated race to another receptionist and keeps the winner's booking", () => {
    const token = signIn(DANA);
    expect(call("POST", "/demo/race", token, { on: true }).status).toBe(200);
    const slot = firstFreeSlot(token, 1, 2, "2026-12-15");
    const before = loadDb().appointments.length;
    const res = call("POST", "/appointments", token, { patientCode: "PT-00142", serviceId: 2, providerId: 1, startAt: slot.startAt });
    expect(res.status).toBe(409);
    expect(loadDb().appointments.length).toBe(before + 1);
    expect(loadDb().demo.raceNextBooking).toBe(false);
  });

  it("rejects a time held for walk-ins", () => {
    const token = signIn(DANA);
    const res = call("POST", "/appointments", token, { patientCode: "PT-00142", serviceId: 2, providerId: 1, startAt: new Date(2026, 11, 14, 12, 0).toISOString() });
    expect(res.status).toBe(422);
  });
});

describe("cancellation and outcomes", () => {
  it("records Cancelled with 24 hours' notice and Late cancelled inside it", () => {
    const token = signIn(DANA);
    const far = firstFreeSlot(token, 3, 2, "2026-12-16");
    const near = firstFreeSlot(token, 3, 2, "2026-12-08");
    const a = (call("POST", "/appointments", token, { patientCode: "PT-00200", serviceId: 2, providerId: 3, startAt: far.startAt }).body as BookingResult).appointment;
    const b = (call("POST", "/appointments", token, { patientCode: "PT-00201", serviceId: 2, providerId: 3, startAt: near.startAt }).body as BookingResult).appointment;

    const c1 = call("POST", `/appointments/${a.id}/cancel`, token, { reason: "Patient request" });
    expect((c1.body as AppointmentView).status).toBe("cancelled");
    expect((c1.body as AppointmentView).reminder?.status).toBe("withdrawn");

    const c2 = call("POST", `/appointments/${b.id}/cancel`, token, { reason: "Patient request" });
    expect((c2.body as AppointmentView).status).toBe("late_cancelled");
    expect(loadDb().followUps.some((f) => f.appointmentId === b.id && !f.closedAt)).toBe(true);
  });

  it("needs an override and a reason to record attended before the start", () => {
    const token = signIn(DANA);
    const slot = firstFreeSlot(token, 1, 2, "2026-12-14");
    const appt = (call("POST", "/appointments", token, { patientCode: "PT-00300", serviceId: 2, providerId: 1, startAt: slot.startAt }).body as BookingResult).appointment;
    expect(call("POST", `/appointments/${appt.id}/outcome`, token, { outcome: "attended" }).status).toBe(422);
    expect(call("POST", `/appointments/${appt.id}/outcome`, token, { outcome: "attended", override: true }).status).toBe(422);
    expect(call("POST", `/appointments/${appt.id}/outcome`, token, { outcome: "attended", override: true, note: "Seen early by arrangement" }).status).toBe(200);
  });

  it("scenario 3: a no-show updates the history and the follow-up list together", () => {
    const token = signIn(DANA);
    const db = loadDb();
    const due =
      db.appointments.find((a) => a.clinicId === 1 && a.status === "booked" && new Date(a.startAt).getTime() < NOW.getTime() && dayKey(new Date(a.startAt)) === "2026-12-08") ??
      db.appointments.find((a) => a.clinicId === 1 && (a.status === "booked" || a.status === "arrived") && new Date(a.startAt).getTime() < NOW.getTime());
    expect(due).toBeDefined();
    const res = call("POST", `/appointments/${due!.id}/outcome`, token, { outcome: "no_show", note: "No contact on the day" });
    expect(res.status).toBe(200);
    const history = (res.body as { history: { label: string }[] }).history;
    expect(history[0].label).toMatch(/No-show/);
    expect(loadDb().followUps.some((f) => f.appointmentId === due!.id && f.reason === "no_show" && !f.closedAt)).toBe(true);
  });
});

describe("scenario 2: leave over booked appointments", () => {
  it("keeps the leave pending until every appointment has a decision", () => {
    const manager = signIn(MARCUS);
    const reception = signIn(DANA);
    const slot = firstFreeSlot(reception, 1, 2, "2026-12-15");
    const appt = (call("POST", "/appointments", reception, { patientCode: "PT-00618", serviceId: 2, providerId: 1, startAt: slot.startAt }).body as BookingResult).appointment;

    const start = new Date(appt.startAt);
    const res = call("POST", "/providers/1/leave", manager, { startAt: new Date(start.getTime() - HOUR).toISOString(), endAt: new Date(start.getTime() + HOUR).toISOString() });
    expect(res.status).toBe(201);
    const { leave, conflicts } = res.body as LeaveResult;
    expect(leave.status).toBe("pending");
    expect(conflicts.map((c) => c.id)).toContain(appt.id);

    expect(call("POST", `/leave/${leave.id}/apply`, manager, { decisions: {} }).status).toBe(422);
    const detail = call("GET", `/leave/${leave.id}/conflicts`, manager).body as LeaveConflicts;
    const decisions = Object.fromEntries(detail.conflicts.map((c) => [c.appointment.id, { type: "reschedule" }]));
    const applied = call("POST", `/leave/${leave.id}/apply`, manager, { decisions });
    expect(applied.status).toBe(200);
    const after = loadDb().appointments.find((a) => a.id === appt.id)!;
    expect(after.status).toBe("cancelled");
    expect(after.cancelReason).toBe("Provider leave");
    expect(loadDb().followUps.some((f) => f.appointmentId === appt.id && f.reason === "provider_leave")).toBe(true);
  });
});

describe("scenario 4 and 5: analytics and capacity planning", () => {
  it("compares two clinics on the same definitions", () => {
    const token = signIn(MARCUS);
    const res = call("GET", "/kpis?clinics=1,2&service=all&period=12m", token);
    expect(res.status).toBe(200);
    const k = res.body as KpiResponse;
    expect(k.perClinic).toHaveLength(2);
    for (const c of k.perClinic) {
      expect(c.kpi.noShowRate).toBeGreaterThan(0.15);
      expect(c.kpi.noShowRate).toBeLessThan(0.3);
      expect(c.kpi.utilisation).toBeGreaterThan(0.4);
      expect(c.kpi.utilisation).toBeLessThan(0.75);
    }
    const eligible = k.perClinic.reduce((s, c) => s + c.kpi.eligible, 0);
    expect(k.totals.eligible).toBe(eligible);
  });

  it("filters by provider, weekday and lead time, in step with the breakdown", () => {
    const token = signIn(MARCUS);
    const kpis = (query: string) => call("GET", `/kpis?clinics=1&${query}`, token).body as KpiResponse;
    const whole = kpis("period=12m");
    const detail = call("GET", "/kpis/breakdown?clinic=1", token).body as BreakdownResponse;

    const byProvider = whole.providers.map((p) => ({ id: p.id, totals: kpis(`provider=${p.id}`).totals }));
    expect(byProvider.reduce((n, p) => n + p.totals.eligible, 0)).toBe(whole.totals.eligible);
    for (const row of detail.byProvider) {
      const { totals } = byProvider.find((p) => p.id === row.providerId)!;
      expect([totals.eligible, totals.noShowRate, totals.utilisation]).toEqual([row.appointments, row.noShowRate, row.utilisation]);
    }

    const byWeekday = [1, 2, 3, 4, 5, 6, 7].map((day) => kpis(`weekday=${day}`));
    expect(byWeekday.reduce((n, k) => n + k.totals.eligible, 0)).toBe(whole.totals.eligible);
    expect(byWeekday.flatMap((k) => k.byWeekday)).toEqual(whole.byWeekday);

    const byLead = LEAD_BANDS.map((b) => kpis(`lead=${b.key}`).totals);
    expect(byLead.map((t) => [t.eligible, t.noShowRate])).toEqual(detail.byLead.map((l) => [l.eligible, l.rate]));
    expect(byLead.reduce((n, t) => n + t.utilisation, 0)).toBeCloseTo(whole.totals.utilisation, 10);

    for (const bad of ["provider=999", "provider=6", "weekday=8", "lead=10"]) expect(call("GET", `/kpis?clinics=1&${bad}`, token).status).toBe(422);
    const csv = call("GET", "/kpis/export.csv?clinics=1&provider=1&weekday=2&lead=29-plus", token) as { text?: string };
    expect(csv.text?.split("\n")[0]).toContain("provider: Provider 01 · weekday: Tuesday · lead time: 29+ days");
  });

  it("stores each scenario run with its assumptions and lowers no-shows with more reminders", () => {
    const token = signIn(MARCUS);
    const base = call("GET", "/scenarios/baseline", token).body as { metrics: { noShowRate: number } };
    const res = call("POST", "/scenarios", token, { reminderCoverage: 0.95, reviewMinutes: 20, walkInSlots: 5, overbooking: false });
    expect(res.status).toBe(201);
    const run = res.body as ScenarioRun;
    expect(run.assumptions.reminderCoverage).toBe(0.95);
    expect(run.result.noShowRate).toBeLessThan(base.metrics.noShowRate);
    expect((call("GET", "/scenarios", token).body as ScenarioRun[])[0].number).toBe(run.number);
  });
});

describe("scenario 6: access control", () => {
  it("denies another clinic's appointment and logs the attempt", () => {
    const token = signIn(DANA);
    const other = loadDb().appointments.find((a) => a.clinicId === 2 && a.status === "booked")!;
    const read = call("GET", `/appointments/${other.id}`, token);
    expect(read.status).toBe(403);
    expect(JSON.stringify(read.body)).not.toContain(String(other.patientId));
    const write = call("POST", `/appointments/${other.id}/cancel`, token, { reason: "Patient request" });
    expect(write.status).toBe(403);
    expect(loadDb().appointments.find((a) => a.id === other.id)!.status).toBe("booked");
    const denials = loadDb().audit.filter((e) => e.outcome === "denied" && e.entityId === String(other.id) && e.userId === 1);
    expect(denials.map((e) => e.action)).toEqual(expect.arrayContaining(["appointment:read", "appointment:update"]));
  });

  it("opens nothing on a one-time password until it is replaced", () => {
    const priya = signIn(PRIYA);
    const created = call("POST", "/users", priya, { name: "New Starter", email: "starter@example.test", role: "reception", clinicId: 1 });
    const otp = (created.body as { oneTimePassword: string }).oneTimePassword;
    const login = (password: string) => call("POST", "/auth/login", null, { email: "starter@example.test", password });
    const { token, user } = login(otp).body as LoginResult;
    expect(user.mustChangePassword).toBe(true);
    expect(call("GET", "/dashboard/today", token)).toMatchObject({ status: 403, body: { passwordChange: true } });

    const change = (currentPassword: string, newPassword: string) => call("POST", "/auth/password", token, { currentPassword, newPassword });
    expect(change(otp, "too-short")).toMatchObject({ status: 422, body: { field: "newPassword" } });
    expect(change("wrong", "a-longer-password")).toMatchObject({ status: 422, body: { field: "currentPassword" } });
    expect(change(otp, "a-longer-password")).toMatchObject({ status: 200, body: { mustChangePassword: false } });
    expect(call("GET", "/dashboard/today", token).status).toBe(200);
    expect(login(otp).status).toBe(401);
    expect(login("a-longer-password").status).toBe(200);
  });

  it("keeps analytics and administration to the roles that need them", () => {
    expect(call("GET", "/kpis", signIn(TOMAS)).status).toBe(403);
    expect(call("GET", "/audit", signIn(MARCUS)).status).toBe(403);
    expect(call("GET", "/audit", signIn(PRIYA)).status).toBe(200);
  });

  it("lets a provider see only their own sessions and mark only their own patients", () => {
    const token = signIn(AYLIN);
    expect(call("GET", "/me/sessions", token).status).toBe(200);
    const other = loadDb().appointments.find((a) => a.providerId === 3 && a.status === "booked")!;
    expect(call("POST", `/appointments/${other.id}/outcome`, token, { outcome: "attended", override: true, note: "x" }).status).toBe(403);
  });

  it("writes each policy change to the audit log", () => {
    const token = signIn(PRIYA);
    const res = call("PATCH", "/settings", token, { lateCancelHours: 48 });
    expect(res.status).toBe(200);
    expect(loadDb().audit.at(-1)).toMatchObject({ action: "settings:update", entityId: "lateCancelHours", outcome: "allowed" });
    expect(call("PATCH", "/settings", token, { lateCancelHours: 7 }).status).toBe(422);
  });
});
