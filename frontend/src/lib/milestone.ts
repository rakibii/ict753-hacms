/**
 * What the 70% milestone build contains. The side menu, the Build progress page
 * and the pages of the modules left out all read this file, so they agree.
 *
 * Screens are counted from docs/design/ui-ux/screen-inventory.md (28 in all).
 * Weeks and work packages follow Table 7 of the Assessment 2 proposal; the admin
 * editing screens have no work package of their own there and are grouped with WP7.
 */

export type ModuleState = "in" | "part" | "out";

export interface ModuleProgress {
  name: string;
  state: ModuleState;
  /** Screens in this build, then screens in the whole design. */
  screens: [number, number];
  here?: string;
  next?: string;
}

export const MODULES: ModuleProgress[] = [
  { name: "Appointment booking", state: "in", screens: [7, 7], here: "Find a patient, book, reschedule, cancel and check in. A double booking is refused." },
  { name: "Availability and scheduling", state: "in", screens: [4, 4], here: "Calendar, rosters, leave over booked appointments, services and clinic hours." },
  { name: "Attendance and outcomes", state: "in", screens: [3, 3], here: "Attended, no-show and late-cancelled, an append-only status history and the follow-up list." },
  { name: "Operational dashboard", state: "in", screens: [1, 1], here: "Today's queue, unused slots, capacity at risk and follow-ups." },
  { name: "Sign-in and shared screens", state: "in", screens: [3, 3], here: "Sign-in by role, Access denied, and the empty, loading and error states." },
  {
    name: "Administration and audit",
    state: "part",
    screens: [2, 5],
    here: "Accounts list, permission matrix and audit log.",
    next: "Adding and editing accounts, clinics and providers, policy settings.",
  },
  {
    name: "Reminder workflow",
    state: "part",
    screens: [0, 1],
    here: "A simulated reminder is queued, moved or withdrawn with its booking.",
    next: "The queue screen, simulated sending and retries.",
  },
  { name: "Management analytics", state: "out", screens: [0, 2], next: "No-show and utilisation by clinic, service, provider and period." },
  { name: "Capacity planning", state: "out", screens: [0, 2], next: "What-if scenarios compared with the baseline, and saved runs." },
];

export const SCREENS_HERE = MODULES.reduce((n, m) => n + m.screens[0], 0);
export const SCREENS_TOTAL = MODULES.reduce((n, m) => n + m.screens[1], 0);

/** Operations in the API document at /docs: this build, then the whole design. */
export const API_OPERATIONS: [number, number] = [42, 62];

/** The six acceptance scenarios of the Project 03 brief. */
export const SCENARIOS: { n: number; text: string; here: boolean }[] = [
  { n: 1, text: "A second booking for the same slot is refused and nothing is saved.", here: true },
  { n: 2, text: "Leave over booked appointments is flagged for a decision, never silently deleted.", here: true },
  { n: 3, text: "A no-show updates the dashboard and the status history together.", here: true },
  { n: 4, text: "Two clinics are compared on the same no-show and utilisation definitions.", here: false },
  { n: 5, text: "A reminder-policy scenario is compared with the baseline and saved.", here: false },
  { n: 6, text: "An edit to another clinic's appointment is denied and logged.", here: true },
];

export const NEXT_STEPS: { weeks: string; wp: string; text: string }[] = [
  { weeks: "Weeks 8–10", wp: "WP8", text: "Test plan, testing and fixes." },
  { weeks: "Weeks 9–10", wp: "WP7", text: "Reminder queue, management analytics, capacity planning and the admin editing screens." },
  { weeks: "Weeks 10–11", wp: "WP9", text: "Final report and handover guide." },
  { weeks: "Weeks 11–12", wp: "WP10", text: "Presentation and live demonstration." },
];

/* ------------------------------------------------------------------ modules left out of this build */

export interface PlannedModule {
  title: string;
  points: string[];
  /** The part of the module that already works in this build. */
  here: string;
  /** The design mock-up, from docs/design/ui-ux/screens. */
  design: { src: string; width: number; height: number };
}

export const PLANNED: Record<"reminders" | "analytics" | "capacity" | "clinics" | "settings", PlannedModule> = {
  reminders: {
    title: "Reminder queue",
    points: [
      "Every simulated SMS and email with its state: queued, sent, failed, skipped or withdrawn.",
      "Simulated sending 48 hours ahead, with a retry when one fails.",
      "Reminder coverage over the last 12 months.",
    ],
    here: "Each booking already queues a simulated reminder, and rescheduling or cancelling moves or withdraws it. Open any appointment to see it in the status history.",
    design: { src: "/design/reminders.png", width: 1020, height: 900 },
  },
  analytics: {
    title: "Management analytics",
    points: [
      "No-show rate, utilisation, unused capacity, cancellations, lead time and delay.",
      "Filters by clinic, service and period, with a breakdown by provider and booking lead time.",
      "A CSV download of the same figures.",
    ],
    here: "The KPI definitions are in the database views, and the dashboard already shows the clinic's 12-month no-show rate.",
    design: { src: "/design/analytics.png", width: 1020, height: 963 },
  },
  capacity: {
    title: "Capacity planning",
    points: [
      "Change reminder coverage, review length, walk-in slots or simulated overbooking.",
      "See the estimated change in no-shows, utilisation and unserved demand against the baseline.",
      "Keep each run with its assumptions, always labelled as an estimate.",
    ],
    here: "Rosters, service lengths, clinic hours and the walk-in hold can be changed now, under Rosters and Services.",
    design: { src: "/design/capacity.png", width: 1020, height: 960 },
  },
  clinics: {
    title: "Clinics and providers",
    points: ["Add a clinic with its open days and hours.", "Add a provider record at a clinic.", "Bring a new clinic in by configuration, with no code change."],
    here: "Three clinics and 13 providers are set up. A clinic manager can change opening hours, services and rosters.",
    design: { src: "/design/clinics.png", width: 1020, height: 960 },
  },
  settings: {
    title: "Policy settings",
    points: [
      "Change the late-cancellation notice, booking window, reminder timing, idle sign-out and lock-out.",
      "Show the KPI definitions, read-only.",
      "Write every change to the audit log.",
    ],
    here: "The rules run on the default values: 24 hours' cancellation notice, a 12-week booking window, reminders 48 hours ahead, sign-out after 30 idle minutes and a lock after 5 failed sign-ins.",
    design: { src: "/design/settings.png", width: 1020, height: 1198 },
  },
};

/** Permissions in the matrix whose screens are not in this build. */
export const PLANNED_PERMISSIONS = new Set(["analytics:read", "scenario:run", "masterdata:manage", "settings:manage"]);
