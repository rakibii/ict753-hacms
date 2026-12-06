/**
 * What-if engine for capacity planning (acceptance scenario 5).
 *
 * The baseline is the last 12 months across all clinics. Every result is an
 * ESTIMATE from past attendance, stored with its assumptions so the comparison
 * can be reproduced. Nothing here changes a live appointment.
 *
 * Model, step by step:
 *  1. Reminder coverage c: no-show rate = rate among reminded * c + rate among
 *     unreminded * (1 - c). Assumes newly reminded patients behave like those
 *     already reminded.
 *  2. Review length L (baseline 20 min): attended reviews occupy L minutes; the
 *     minutes released (or consumed) by every booked review become new slots,
 *     of which PACKING (80%) form whole bookable slots, filled at the baseline
 *     booking rate. Because utilisation counts occupied minutes, shorter
 *     reviews can serve more patients while utilisation falls.
 *  3. Walk-in slots held per clinic day: each slot released becomes 20 bookable
 *     minutes, filled at the baseline booking rate.
 *  4. Simulated overbooking: one extra booking per provider day, placed in the
 *     two hours with the highest no-show rate. It recovers time only when the
 *     original patient does not come, and adds waiting when both arrive.
 *  5. Unserved requests (no slot offered within 14 days) fall by the share of
 *     new bookings that go to them. Mean wait rises as the schedule fills.
 */
import type { ScenarioAssumptions, ScenarioMetrics } from "../types";
import { collect, periodRange } from "./kpi";
import type { MockDB } from "./state";
import { addDaysKey, dayKey, now } from "../time";
import { fmtDayMonth } from "../format";

export const MODEL = {
  baselineReviewMinutes: 20,
  walkInSlotMinutes: 20,
  packing: 0.8,
  unservedShareOfNewBookings: 0.06,
  unservedShareOfOverbooking: 0.02,
  overbookingWaitMinutes: 2.2,
  shorterReviewWaitPerMinute: 0.1,
  waitElasticity: 1.5,
} as const;

export interface BaselineStats {
  metrics: ScenarioMetrics;
  assumptions: ScenarioAssumptions;
  eligible: number;
  noShowReminded: number;
  noShowUnreminded: number;
  lateCancelRate: number;
  availableMinutes: number;
  occupiedMinutes: number;
  meanAttendedMinutes: number;
  meanBookedMinutes: number;
  bookingRate: number;
  reviewsBooked: number;
  reviewsAttended: number;
  clinicDays: number;
  providerDays: number;
  peakHours: { hour: number; rate: number }[];
  periodLabel: string;
}

const cache = new Map<string, BaselineStats>();

export function baselineStats(db: MockDB): BaselineStats {
  const today = dayKey(now());
  const key = `${db.anchorDay}|${today}|${db.clinics.map((c) => c.walkInSlots).join(",")}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { from, to } = periodRange(today, "12m");
  const clinics = db.clinics.map((c) => c.id);
  const { records, avail, unserved } = collect(db, { clinics, service: "all", from, to });

  const eligibleRows = records.filter((r) => r.st !== "cancelled");
  const E = eligibleRows.length || 1;
  const noShows = eligibleRows.filter((r) => r.st === "no_show").length;
  const late = eligibleRows.filter((r) => r.st === "late_cancelled").length;
  const reminded = eligibleRows.filter((r) => r.rem);
  const unreminded = eligibleRows.filter((r) => !r.rem);
  const rate = (rows: typeof eligibleRows) => (rows.length ? rows.filter((r) => r.st === "no_show").length / rows.length : 0);
  const attended = eligibleRows.filter((r) => r.st === "attended");
  const occupied = attended.reduce((s, r) => s + r.min, 0);
  const available = avail.reduce((s, a) => s + a.minutes, 0) || 1;
  const bookedMinutes = eligibleRows.reduce((s, r) => s + r.min, 0);
  const delays = attended.filter((r) => r.delay != null).map((r) => r.delay as number);

  const byHour = new Map<number, { n: number; ns: number }>();
  for (const r of eligibleRows) {
    const h = byHour.get(r.hour) ?? { n: 0, ns: 0 };
    h.n += 1;
    if (r.st === "no_show") h.ns += 1;
    byHour.set(r.hour, h);
  }
  const peakHours = [...byHour.entries()]
    .filter(([, v]) => v.n > 200)
    .map(([hour, v]) => ({ hour, rate: v.ns / v.n }))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 2);

  const clinicDays = new Set(avail.map((a) => `${a.c}|${a.day}`)).size;
  const meanBooked = bookedMinutes / E;
  const utilisation = occupied / available;
  const coverage = reminded.length / E;
  const walkIn = Math.round(db.clinics.reduce((s, c) => s + c.walkInSlots, 0) / db.clinics.length);

  const stats: BaselineStats = {
    metrics: {
      noShowRate: noShows / E,
      utilisation,
      unusedHours: Math.max(0, available - occupied) / 60,
      unservedRequests: unserved.reduce((s, u) => s + u.count, 0),
      meanWaitMinutes: delays.length ? delays.reduce((s, d) => s + d, 0) / delays.length : 0,
    },
    assumptions: {
      reminderCoverage: Math.round(coverage * 100) / 100,
      reviewMinutes: MODEL.baselineReviewMinutes,
      walkInSlots: walkIn,
      overbooking: false,
    },
    eligible: E,
    noShowReminded: rate(reminded),
    noShowUnreminded: rate(unreminded),
    lateCancelRate: late / E,
    availableMinutes: available,
    occupiedMinutes: occupied,
    meanAttendedMinutes: attended.length ? occupied / attended.length : meanBooked,
    meanBookedMinutes: meanBooked,
    bookingRate: Math.min(1, bookedMinutes / available),
    reviewsBooked: records.filter((r) => r.svc === "Review").length,
    reviewsAttended: attended.filter((r) => r.svc === "Review").length,
    clinicDays,
    providerDays: avail.length,
    peakHours,
    periodLabel: `12 months to ${fmtDayMonth(addDaysKey(to, -1), true)}`,
  };
  cache.set(key, stats);
  return stats;
}

export function runModel(b: BaselineStats, a: ScenarioAssumptions): ScenarioMetrics {
  const base = b.metrics;
  // 1. Reminders
  const noShow = b.noShowReminded * a.reminderCoverage + b.noShowUnreminded * (1 - a.reminderCoverage);
  const attendRate = Math.max(0, 1 - noShow - b.lateCancelRate);
  let occupied = b.occupiedMinutes + b.eligible * (base.noShowRate - noShow) * b.meanAttendedMinutes;
  let available = b.availableMinutes;

  // 2. Review length
  const reviewDelta = MODEL.baselineReviewMinutes - a.reviewMinutes;
  occupied -= b.reviewsAttended * reviewDelta;
  const reviewSlots = ((b.reviewsBooked * reviewDelta) / b.meanBookedMinutes) * MODEL.packing;

  // 3. Walk-in slots
  const released = (b.assumptions.walkInSlots - a.walkInSlots) * b.clinicDays;
  available += released * MODEL.walkInSlotMinutes;
  const walkInSlots = (released * MODEL.walkInSlotMinutes) / b.meanBookedMinutes;

  const newBookings = (reviewSlots + walkInSlots) * b.bookingRate;
  occupied += newBookings * attendRate * b.meanBookedMinutes;

  // 4. Overbooking (simulation only)
  let overbooked = 0;
  if (a.overbooking && b.peakHours.length) {
    const peakRate = b.peakHours.reduce((s, h) => s + h.rate, 0) / b.peakHours.length;
    overbooked = b.providerDays;
    occupied += overbooked * peakRate * (1 - peakRate - b.lateCancelRate) * b.meanBookedMinutes;
  }

  occupied = Math.max(0, Math.min(occupied, available));
  const utilisation = occupied / available;
  const unserved = Math.max(0, base.unservedRequests - newBookings * MODEL.unservedShareOfNewBookings - overbooked * MODEL.unservedShareOfOverbooking);
  const wait =
    base.meanWaitMinutes * Math.pow(utilisation / Math.max(base.utilisation, 0.01), MODEL.waitElasticity) +
    (a.overbooking ? MODEL.overbookingWaitMinutes : 0) +
    Math.max(0, reviewDelta) * MODEL.shorterReviewWaitPerMinute;

  return {
    noShowRate: noShow,
    utilisation,
    unusedHours: (available - occupied) / 60,
    unservedRequests: Math.round(unserved),
    meanWaitMinutes: wait,
  };
}

export { describeAssumptions } from "../format";
