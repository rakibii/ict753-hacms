/**
 * The no-show rate on the dashboard, on the same definition as the API
 * (backend/app/kpi.py) and the SQL views:
 *
 *   eligible      = attended + no-show + late-cancelled
 *   no-show rate  = no-shows / eligible
 *
 * The other KPIs come with the management analytics screens, which are not in
 * the 70% milestone build.
 */
import { addDaysKey, dayKey } from "../time";
import { buildHistory } from "./history";
import type { MockDB } from "./state";

const PERIOD_DAYS = 365;
const ELIGIBLE = new Set(["attended", "no_show", "late_cancelled"]);

/** A clinic's no-show rate over the last 12 months. The period ends yesterday, so today's open appointments never count. */
export function clinicNoShowRate(db: MockDB, clinicId: number, today: string): number {
  const from = addDaysKey(today, -PERIOD_DAYS);
  const history = buildHistory(db.anchorDay);
  let eligible = 0;
  let noShows = 0;
  const count = (day: string, status: string) => {
    if (day < from || day >= today || !ELIGIBLE.has(status)) return;
    eligible += 1;
    if (status === "no_show") noShows += 1;
  };
  for (const r of history.records) if (r.c === clinicId) count(r.day, r.st);
  // The live schedule carries on where the history stops.
  for (const a of db.appointments) {
    if (a.clinicId !== clinicId) continue;
    const day = dayKey(new Date(a.startAt));
    if (day >= history.to) count(day, a.status);
  }
  return eligible ? noShows / eligible : 0;
}
