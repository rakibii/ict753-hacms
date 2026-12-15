/**
 * Twelve months of synthetic appointment history.
 *
 * Generated in the browser with the same rules as database/seed/generate_seed.py:
 * a fixed random seed, Monday-to-Friday clinics (Gosford also on Saturday),
 * about 18% of slots left unbooked, quieter December and January, and no-shows
 * that rise with booking lead time (Dantas et al., 2018). Reminders lower the
 * no-show rate. This build reads the outcomes for the dashboard's no-show rate;
 * available minutes and unserved requests are for the analytics screens to come.
 *
 * Records are compact and read-only. They cover the days before the live
 * mock schedule begins, so no appointment is counted twice.
 */
import { CLINICS, PROVIDERS, ROSTERS, SERVICES } from "./reference";
import { RANDOM_SEED, gamma2, hashString, makeRng, poisson, type Rng } from "./rng";
import { addDaysKey, hmToMinutes, overlaps, weekdayOfKey } from "../time";

export type HistStatus = "attended" | "no_show" | "late_cancelled" | "cancelled";

export interface HistRecord {
  c: number; // clinic id
  p: number; // provider id
  svc: string; // service name
  day: string; // yyyy-mm-dd
  wd: number; // ISO weekday
  hour: number; // start hour
  lead: number; // whole days from booking to appointment
  st: HistStatus;
  min: number; // scheduled minutes
  rem: boolean; // a reminder was sent
  delay: number | null; // minutes from start to seen, attended only
}

export interface AvailRecord {
  c: number;
  p: number;
  day: string;
  minutes: number;
  services: string[];
}

export interface UnservedRecord {
  c: number;
  day: string;
  count: number;
}

export interface HistoryData {
  from: string; // inclusive
  to: string; // exclusive: the live mock schedule starts here
  records: HistRecord[];
  avail: AvailRecord[];
  unserved: UnservedRecord[];
}

/** Days of history before the live mock schedule. */
export const HISTORY_DAYS = 365;
/** The live mock schedule starts this many days before today. */
export const LIVE_PAST_DAYS = 14;

const cache = new Map<string, HistoryData>();

const HOUR_FACTOR: Record<number, number> = { 7: 1.18, 8: 1.16, 9: 1.0, 10: 0.94, 11: 0.95, 13: 0.96, 14: 1.0, 15: 1.06, 16: 1.14, 17: 1.18 };
const WEEKDAY_FACTOR: Record<number, number> = { 1: 1.03, 2: 0.99, 3: 1.02, 4: 0.98, 5: 0.98, 6: 1.04 };
const SERVICE_FACTOR: Record<string, number> = { "Initial consultation": 0.9, Review: 1.08, Physiotherapy: 1.0 };

export const BASE_NO_SHOW = 0.17;
export const LATE_CANCEL_RATE = 0.065;
export const CANCEL_RATE = 0.03;
export const REMINDED_FACTOR = 0.85;
export const UNREMINDED_FACTOR = 1.225;

export function noShowProbability(lead: number, reminded: boolean, hour: number, weekday: number, service: string): number {
  const base = Math.min(0.45, BASE_NO_SHOW * (1 + lead / 45));
  return base * (reminded ? REMINDED_FACTOR : UNREMINDED_FACTOR) * (HOUR_FACTOR[hour] ?? 1) * (WEEKDAY_FACTOR[weekday] ?? 1) * (SERVICE_FACTOR[service] ?? 1);
}

/** Picks a service for a provider: GPs see 30% initial consultations and 70% reviews. */
export function pickService(rng: Rng, discipline: string): { name: string; minutes: number } {
  if (discipline === "Physiotherapy") return { name: "Physiotherapy", minutes: 30 };
  return rng() < 0.3 ? { name: "Initial consultation", minutes: 45 } : { name: "Review", minutes: 20 };
}

export function buildHistory(anchorDay: string): HistoryData {
  const hit = cache.get(anchorDay);
  if (hit) return hit;

  const rng = makeRng(RANDOM_SEED ^ hashString(`history:${anchorDay}`));
  const from = addDaysKey(anchorDay, -(HISTORY_DAYS + LIVE_PAST_DAYS));
  const to = addDaysKey(anchorDay, -LIVE_PAST_DAYS);
  const records: HistRecord[] = [];
  const avail: AvailRecord[] = [];
  const unserved: UnservedRecord[] = [];

  for (let key = from; key < to; key = addDaysKey(key, 1)) {
    const wd = weekdayOfKey(key);
    const month = Number(key.slice(5, 7));
    const seasonal = month === 12 || month === 1 ? 0.75 : 1;

    if (wd === 1) {
      for (const clinic of CLINICS) unserved.push({ c: clinic.id, day: key, count: poisson(rng, 2.6) });
    }

    for (const provider of PROVIDERS) {
      const clinic = CLINICS.find((c) => c.id === provider.clinicId)!;
      if (!clinic.openDays.includes(wd)) continue;
      const day = ROSTERS.find((r) => r.providerId === provider.id)?.days.find((d) => d.weekday === wd);
      if (!day) continue;

      const s = hmToMinutes(day.start);
      const e = hmToMinutes(day.end);
      const holds = [{ start: hmToMinutes(clinic.walkInStart), end: hmToMinutes(clinic.walkInEnd) }];
      if (day.breakStart && day.breakEnd) holds.push({ start: hmToMinutes(day.breakStart), end: hmToMinutes(day.breakEnd) });
      let minutes = e - s;
      const merged = holds
        .map((h) => ({ start: Math.max(s, h.start), end: Math.min(e, h.end) }))
        .filter((h) => h.end > h.start)
        .sort((a, b) => a.start - b.start)
        .reduce<{ start: number; end: number }[]>((acc, h) => {
          const last = acc[acc.length - 1];
          if (last && h.start <= last.end) last.end = Math.max(last.end, h.end);
          else acc.push({ ...h });
          return acc;
        }, []);
      for (const h of merged) minutes -= h.end - h.start;

      const services = SERVICES.filter((sv) => sv.clinicId === clinic.id && sv.providerIds.includes(provider.id)).map((sv) => sv.name);
      avail.push({ c: clinic.id, p: provider.id, day: key, minutes, services });

      let cursor = s;
      while (cursor < e) {
        const hold = merged.find((h) => cursor >= h.start && cursor < h.end);
        if (hold) {
          cursor = hold.end;
          continue;
        }
        const svc = pickService(rng, provider.discipline);
        const end = cursor + svc.minutes;
        if (end > e) break;
        const clash = merged.find((h) => overlaps(cursor, end, h.start, h.end));
        if (clash) {
          cursor = clash.end;
          continue;
        }
        if (rng() < 0.18 * (2 - seasonal)) {
          cursor = end;
          continue;
        }
        const lead = Math.floor(gamma2(rng, 7));
        const rem = lead >= 2 && rng() < 0.62;
        const hour = Math.floor(cursor / 60);
        const pNoShow = noShowProbability(lead, rem, hour, wd, svc.name);
        const roll = rng();
        let st: HistStatus;
        if (roll < CANCEL_RATE) st = "cancelled";
        else if (roll < CANCEL_RATE + LATE_CANCEL_RATE) st = "late_cancelled";
        else if (roll < CANCEL_RATE + LATE_CANCEL_RATE + pNoShow) st = "no_show";
        else st = "attended";
        records.push({
          c: clinic.id,
          p: provider.id,
          svc: svc.name,
          day: key,
          wd,
          hour,
          lead,
          st,
          min: svc.minutes,
          rem,
          delay: st === "attended" ? Math.round(gamma2(rng, 3.7) * 10) / 10 : null,
        });
        cursor = end;
      }
    }
  }

  const data = { from, to, records, avail, unserved };
  cache.set(anchorDay, data);
  return data;
}
