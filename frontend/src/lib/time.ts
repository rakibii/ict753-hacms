/**
 * Clock and local-date helpers.
 *
 * All times are handled in the browser's local time zone, which for the
 * demonstration is Australia/Sydney. Dates without a time are "day keys"
 * (yyyy-mm-dd). The clock can be pinned with NEXT_PUBLIC_DEMO_NOW so that a
 * recorded demo always lands on a clinic day.
 */

const pinned = process.env.NEXT_PUBLIC_DEMO_NOW;
const loadedAt = Date.now();
let offsetMs = pinned && !Number.isNaN(new Date(pinned).getTime()) ? new Date(pinned).getTime() - loadedAt : 0;

export function now(): Date {
  return new Date(Date.now() + offsetMs);
}

/** Tests use this to fix the clock. */
export function setNow(date: Date | null): void {
  offsetMs = date ? date.getTime() - Date.now() : 0;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function fromDayKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function todayKey(): string {
  return dayKey(now());
}

export function addDays(d: Date, days: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
}

export function addDaysKey(key: string, days: number): string {
  return dayKey(addDays(fromDayKey(key), days));
}

export function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * MINUTE);
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** ISO weekday: Monday = 1 ... Sunday = 7. */
export function isoWeekday(d: Date): number {
  const w = d.getDay();
  return w === 0 ? 7 : w;
}

export function weekdayOfKey(key: string): number {
  return isoWeekday(fromDayKey(key));
}

export function startOfWeekKey(key: string): string {
  const d = fromDayKey(key);
  return dayKey(addDays(d, 1 - isoWeekday(d)));
}

/** "08:30" -> 510 */
export function hmToMinutes(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToHm(total: number): string {
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

/** A Date at the given local "HH:MM" on the given day. */
export function at(key: string, hm: string): Date {
  const d = fromDayKey(key);
  const mins = hmToMinutes(hm);
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  return d;
}

export function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function sameDay(a: Date, b: Date): boolean {
  return dayKey(a) === dayKey(b);
}
