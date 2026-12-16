/**
 * The modules that are not in this build: what each will do, and its design.
 * The weeks on their pages follow Table 7 of the Assessment 2 proposal, where
 * they are work package WP7.
 */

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
