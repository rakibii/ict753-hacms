/**
 * KPI definitions. Each one is defined once here, as in the SQL views, so every
 * screen compares clinics on the same basis:
 *
 *   eligible            = attended + no-show + late-cancelled, start before the period end
 *   no-show rate        = no-shows / eligible
 *   cancellation rate   = (cancelled + late-cancelled) / all scheduled
 *   utilisation         = attended (occupied) minutes / available minutes
 *   unused capacity     = available minutes - occupied minutes
 *   median lead time    = median whole days from booking to appointment, eligible only
 *   average delay       = mean minutes from scheduled start to seen, where recorded
 *
 * Available minutes are rostered minutes less breaks and the walk-in hold.
 *
 * Clinic, provider, weekday and period filter both sides of utilisation. A
 * service or a booking lead time describes appointments, not rostered time, so
 * those two filter the occupied minutes only: utilisation is then the share of
 * the available time that those appointments used.
 */
import { LEAD_BANDS, WEEKDAY_NAMES } from "../format";
import type { KpiValues } from "../types";
import { DAY, MINUTE, addDaysKey, dayKey, weekdayOfKey } from "../time";
import { reminderFor, rosteredMinutes } from "./domain";
import { buildHistory, type AvailRecord, type HistRecord, type UnservedRecord } from "./history";
import type { MockDB } from "./state";

export interface KpiFilter {
  clinics: number[];
  service: string; // service name or "all"
  from: string; // inclusive day key
  to: string; // exclusive day key
  providerId?: number;
  weekday?: number; // ISO weekday
  lead?: string; // a key of LEAD_BANDS or "all"
}

export interface KpiData {
  records: HistRecord[];
  avail: AvailRecord[];
  unserved: UnservedRecord[];
}

export const PERIODS: Record<string, { label: string; days: number }> = {
  "12m": { label: "Last 12 months", days: 365 },
  "6m": { label: "Last 6 months", days: 182 },
  "3m": { label: "Last 3 months", days: 91 },
  "1m": { label: "Last 30 days", days: 30 },
};

/** The period always ends yesterday, so today's open appointments never count. */
export function periodRange(today: string, period: string): { from: string; to: string; label: string } {
  const p = PERIODS[period] ?? PERIODS["12m"];
  return { from: addDaysKey(today, -p.days), to: today, label: p.label };
}

const FINAL = new Set(["attended", "no_show", "late_cancelled", "cancelled"]);

/** History records plus the live schedule's completed appointments, filtered. */
export function collect(db: MockDB, filter: KpiFilter): KpiData {
  const history = buildHistory(db.anchorDay);
  const inClinic = (c: number) => filter.clinics.includes(c);
  const svcOk = (name: string) => filter.service === "all" || name === filter.service;
  const provOk = (p: number) => filter.providerId == null || filter.providerId === p;
  const inRange = (key: string) => key >= filter.from && key < filter.to;
  const dayOk = (key: string) => inRange(key) && (filter.weekday == null || weekdayOfKey(key) === filter.weekday);
  const band = LEAD_BANDS.find((b) => b.key === filter.lead);
  const leadOk = (days: number) => !band || (days >= band.min && days <= band.max);

  const records = history.records.filter((r) => inClinic(r.c) && svcOk(r.svc) && provOk(r.p) && dayOk(r.day) && leadOk(r.lead));
  const avail = history.avail.filter((a) => inClinic(a.c) && provOk(a.p) && dayOk(a.day) && (filter.service === "all" || a.services.includes(filter.service)));
  const unserved = history.unserved.filter((u) => inClinic(u.c) && inRange(u.day));

  const serviceName = new Map(db.services.map((s) => [s.id, s.name]));
  for (const a of db.appointments) {
    if (!FINAL.has(a.status)) continue;
    const start = new Date(a.startAt);
    const key = dayKey(start);
    if (key < history.to || !dayOk(key) || !inClinic(a.clinicId) || !provOk(a.providerId)) continue;
    const svc = serviceName.get(a.serviceId)!;
    const lead = Math.max(0, Math.floor((start.getTime() - new Date(a.bookedAt).getTime()) / DAY));
    if (!svcOk(svc) || !leadOk(lead)) continue;
    const reminder = reminderFor(db, a.id);
    records.push({
      c: a.clinicId,
      p: a.providerId,
      svc,
      day: key,
      wd: weekdayOfKey(key),
      hour: start.getHours(),
      lead,
      st: a.status as HistRecord["st"],
      min: Math.round((new Date(a.endAt).getTime() - start.getTime()) / MINUTE),
      rem: reminder?.status === "sent",
      delay: a.status === "attended" && a.seenAt ? Math.max(0, (new Date(a.seenAt).getTime() - start.getTime()) / MINUTE) : null,
    });
  }

  const liveFrom = history.to > filter.from ? history.to : filter.from;
  for (let key = liveFrom; key < filter.to; key = addDaysKey(key, 1)) {
    if (!dayOk(key)) continue;
    for (const provider of db.providers) {
      if (!inClinic(provider.clinicId) || !provOk(provider.id)) continue;
      const services = db.services.filter((s) => s.providerIds.includes(provider.id)).map((s) => s.name);
      if (filter.service !== "all" && !services.includes(filter.service)) continue;
      const minutes = rosteredMinutes(db, provider, key);
      if (minutes > 0) avail.push({ c: provider.clinicId, p: provider.id, day: key, minutes, services });
    }
  }

  return { records, avail, unserved };
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function kpiValues(records: HistRecord[], avail: AvailRecord[]): KpiValues {
  let eligible = 0;
  let scheduled = 0;
  let noShows = 0;
  let cancels = 0;
  let occupied = 0;
  let delaySum = 0;
  let delayN = 0;
  const leads: number[] = [];
  for (const r of records) {
    scheduled += 1;
    if (r.st === "cancelled" || r.st === "late_cancelled") cancels += 1;
    if (r.st === "cancelled") continue;
    eligible += 1;
    leads.push(r.lead);
    if (r.st === "no_show") noShows += 1;
    if (r.st === "attended") {
      occupied += r.min;
      if (r.delay != null) {
        delaySum += r.delay;
        delayN += 1;
      }
    }
  }
  const available = avail.reduce((sum, a) => sum + a.minutes, 0);
  return {
    eligible,
    scheduled,
    noShowRate: eligible ? noShows / eligible : 0,
    utilisation: available ? occupied / available : 0,
    unusedHours: Math.max(0, available - occupied) / 60,
    cancellationRate: scheduled ? cancels / scheduled : 0,
    medianLeadDays: median(leads),
    averageDelayMinutes: delayN ? delaySum / delayN : 0,
  };
}

export function noShowByWeekday(records: HistRecord[]): { weekday: string; rate: number; eligible: number }[] {
  const out: { weekday: string; rate: number; eligible: number }[] = [];
  for (let wd = 1; wd <= 7; wd += 1) {
    const rows = records.filter((r) => r.wd === wd && r.st !== "cancelled");
    if (!rows.length) continue;
    out.push({ weekday: WEEKDAY_NAMES[wd], rate: rows.filter((r) => r.st === "no_show").length / rows.length, eligible: rows.length });
  }
  return out;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function noShowByMonth(records: HistRecord[], clinics: number[]): { month: string; label: string; rates: Record<number, number | null> }[] {
  const months = [...new Set(records.map((r) => r.day.slice(0, 7)))].sort();
  return months.map((month) => {
    const rates: Record<number, number | null> = {};
    for (const c of clinics) {
      const rows = records.filter((r) => r.c === c && r.day.startsWith(month) && r.st !== "cancelled");
      rates[c] = rows.length ? rows.filter((r) => r.st === "no_show").length / rows.length : null;
    }
    const m = Number(month.slice(5, 7));
    return { month, label: `${MONTH_SHORT[m - 1]} ${month.slice(2, 4)}`, rates };
  });
}

export function noShowByLead(records: HistRecord[]): { band: string; share: number; rate: number; eligible: number }[] {
  const eligible = records.filter((r) => r.st !== "cancelled");
  return LEAD_BANDS.map(({ band, min, max }) => {
    const rows = eligible.filter((r) => r.lead >= min && r.lead <= max);
    return {
      band,
      share: eligible.length ? rows.length / eligible.length : 0,
      rate: rows.length ? rows.filter((r) => r.st === "no_show").length / rows.length : 0,
      eligible: rows.length,
    };
  });
}

/** Clinic no-show rate over the last 12 months, for the operational dashboard. */
export function clinicNoShowRate(db: MockDB, clinicId: number, today: string): number {
  const { from, to } = periodRange(today, "12m");
  const data = collect(db, { clinics: [clinicId], service: "all", from, to });
  return kpiValues(data.records, data.avail).noShowRate;
}

export function reminderCoverage(db: MockDB, clinics: number[], today: string): number {
  const { from, to } = periodRange(today, "12m");
  const data = collect(db, { clinics, service: "all", from, to });
  const eligible = data.records.filter((r) => r.st !== "cancelled");
  return eligible.length ? eligible.filter((r) => r.rem).length / eligible.length : 0;
}

export function dayKeyRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let key = from; key < to; key = addDaysKey(key, 1)) out.push(key);
  return out;
}
