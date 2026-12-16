/**
 * Display formatting. Written out by hand rather than with Intl so that the
 * server render and the browser render always produce identical text.
 */
import type { AppointmentStatus, FollowUpReason, ReminderStatus, Role, Tone } from "./types";
import { DAY, HOUR, MINUTE, dayKey, fromDayKey, now, pad2 } from "./time";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Accepts a Date, an ISO timestamp or a local day key (yyyy-mm-dd). */
const toDate = (v: Date | string) => (typeof v !== "string" ? v : /^\d{4}-\d{2}-\d{2}$/.test(v) ? fromDayKey(v) : new Date(v));

export function fmtTime(v: Date | string): string {
  const d = toDate(v);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtRange(start: Date | string, end: Date | string): string {
  return `${fmtTime(start)} – ${fmtTime(end)}`;
}

/** "Tuesday 8 December" */
export function fmtDayLong(v: Date | string, withYear = false): string {
  const d = toDate(v);
  const base = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return withYear ? `${base} ${d.getFullYear()}` : base;
}

/** "Tue 8 Dec" */
export function fmtDayShort(v: Date | string): string {
  const d = toDate(v);
  return `${WEEKDAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}

/** "8 Dec" or "8 Dec 2026" */
export function fmtDayMonth(v: Date | string, withYear = false): string {
  const d = toDate(v);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
  return withYear ? `${base} ${d.getFullYear()}` : base;
}

/** "8 December 2026" */
export function fmtDateLong(v: Date | string): string {
  const d = toDate(v);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "8 Dec, 10:41" */
export function fmtDateTime(v: Date | string): string {
  return `${fmtDayMonth(v)}, ${fmtTime(v)}`;
}

/** "8 Dec 2026, 09:05" */
export function fmtDateTimeYear(v: Date | string): string {
  return `${fmtDayMonth(v, true)}, ${fmtTime(v)}`;
}

/** "Today, 14:00", "Tomorrow, 09:00" or "Fri 11 Dec, 10:00" */
export function fmtWhen(v: Date | string): string {
  const d = toDate(v);
  const today = dayKey(now());
  const key = dayKey(d);
  if (key === today) return `Today, ${fmtTime(d)}`;
  if (key === dayKey(new Date(now().getTime() + DAY))) return `Tomorrow, ${fmtTime(d)}`;
  return `${fmtDayShort(d)}, ${fmtTime(d)}`;
}

/** "Today 11:00" or "7 Dec 15:05" — used for compact log columns. */
export function fmtStamp(v: Date | string): string {
  const d = toDate(v);
  return dayKey(d) === dayKey(now()) ? `Today ${fmtTime(d)}` : `${fmtDayMonth(d)} ${fmtTime(d)}`;
}

/** "2 days 23 h", "5 h 10 min", "40 min" */
export function fmtDuration(ms: number): string {
  if (ms <= 0) return "0 min";
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  if (days > 0) return `${days} day${days === 1 ? "" : "s"} ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  return `${minutes} min`;
}

export function fmtLeadTime(bookedAt: string, startAt: string): string {
  const days = Math.floor((new Date(startAt).getTime() - new Date(bookedAt).getTime()) / DAY);
  if (days <= 0) return "Same day";
  return `${days} day${days === 1 ? "" : "s"}`;
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-AU");
}

export function fmtPct(rate: number, digits = 1): string {
  return `${(rate * 100).toFixed(digits)}%`;
}

const MINUS = "−";

/** Signed percentage-point change: "−3.2 pts" */
export function fmtPts(delta: number): string {
  const v = delta * 100;
  if (Math.abs(v) < 0.05) return "0.0 pts";
  return `${v < 0 ? MINUS : "+"}${Math.abs(v).toFixed(1)} pts`;
}

export function fmtSigned(n: number, unit = "", digits = 0): string {
  if (Math.abs(n) < Math.pow(10, -digits) / 2) return `0${digits ? "." + "0".repeat(digits) : ""}${unit}`;
  const body = digits ? Math.abs(n).toFixed(digits) : fmtInt(Math.abs(n));
  return `${n < 0 ? MINUS : "+"}${body}${unit}`;
}

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  booked: "Booked",
  arrived: "Checked in",
  attended: "Attended",
  cancelled: "Cancelled",
  late_cancelled: "Late cancelled",
  no_show: "No-show",
};

export const STATUS_TONE: Record<AppointmentStatus, Tone> = {
  booked: "teal",
  arrived: "teal",
  attended: "teal",
  cancelled: "grey",
  late_cancelled: "amber",
  no_show: "red",
};

export const REMINDER_LABEL: Record<ReminderStatus, string> = {
  queued: "Queued",
  sent: "Sent",
  failed: "Failed",
  skipped: "Skipped",
  withdrawn: "Withdrawn",
};

export const REMINDER_TONE: Record<ReminderStatus, Tone> = {
  queued: "grey",
  sent: "teal",
  failed: "red",
  skipped: "amber",
  withdrawn: "grey",
};

export const FOLLOW_UP_LABEL: Record<FollowUpReason, string> = {
  no_show: "No-show",
  late_cancelled: "Late cancelled",
  cancelled: "Cancelled",
  provider_leave: "Provider leave",
};

export const FOLLOW_UP_TONE: Record<FollowUpReason, Tone> = {
  no_show: "red",
  late_cancelled: "amber",
  cancelled: "grey",
  provider_leave: "grey",
};

export const ROLE_LABEL: Record<Role, string> = {
  reception: "Reception",
  clinic_manager: "Clinic manager",
  provider: "Provider",
  administrator: "Administrator",
};

export const CHANNEL_LABEL = { sms: "SMS", email: "Email" } as const;

/** "Reminders 95%, review 15 min, 3 walk-in slots" — a run's assumptions against the baseline. */
export function describeAssumptions(
  a: { reminderCoverage: number; reviewMinutes: number; walkInSlots: number; overbooking: boolean },
  b: { reminderCoverage: number; reviewMinutes: number; walkInSlots: number },
): string {
  const parts: string[] = [];
  if (Math.round(a.reminderCoverage * 100) !== Math.round(b.reminderCoverage * 100)) parts.push(`Reminders ${Math.round(a.reminderCoverage * 100)}%`);
  if (a.reviewMinutes !== b.reviewMinutes) parts.push(`review ${a.reviewMinutes} min`);
  if (a.walkInSlots !== b.walkInSlots) parts.push(`${a.walkInSlots} walk-in slot${a.walkInSlots === 1 ? "" : "s"}`);
  if (a.overbooking) parts.push("simulated overbooking, 2 peak no-show hours");
  if (!parts.length) return "Baseline settings";
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Service names shared by every clinic, used by the analytics filters. */
export const SERVICE_NAMES = ["Initial consultation", "Review", "Physiotherapy"];

/** Booking lead times, as the analytics filter and the breakdown use them. `key` is what a request sends. */
export const LEAD_BANDS: { key: string; band: string; min: number; max: number }[] = [
  { key: "0-2", band: "0–2 days", min: 0, max: 2 },
  { key: "3-7", band: "3–7 days", min: 3, max: 7 },
  { key: "8-14", band: "8–14 days", min: 8, max: 14 },
  { key: "15-28", band: "15–28 days", min: 15, max: 28 },
  { key: "29-plus", band: "29+ days", min: 29, max: Number.POSITIVE_INFINITY },
];

export const WEEKDAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
