/**
 * Domain and API types shared by the interface and the mock API.
 *
 * Field names follow the screen inventory (docs/design/ui-ux/screen-inventory.md)
 * and the data-model additions listed there. HACMS stores fictional patient
 * references only: nothing here models clinical data.
 */

export type Role = "reception" | "clinic_manager" | "provider" | "administrator";

export type AppointmentStatus = "booked" | "arrived" | "attended" | "cancelled" | "late_cancelled" | "no_show";

export type ReminderStatus = "queued" | "sent" | "failed" | "skipped" | "withdrawn";
export type Channel = "sms" | "email";
export type Tone = "teal" | "amber" | "red" | "grey" | "solid";

export interface Clinic {
  id: number;
  name: string;
  shortName: string;
  timezone: string;
  /** ISO weekdays the clinic opens: 1 = Monday ... 7 = Sunday. */
  openDays: number[];
  opens: string; // "08:00"
  closes: string; // "17:30"
  /** Slots held each day for walk-ins; they cannot be booked ahead. */
  walkInSlots: number;
  walkInStart: string;
  walkInEnd: string;
}

export interface ServiceDuration {
  /** Local date (yyyy-mm-dd) from which this length applies to new bookings. */
  from: string;
  minutes: number;
}

export interface Service {
  id: number;
  clinicId: number;
  name: string;
  shortName: string;
  durations: ServiceDuration[];
  active: boolean;
  providerIds: number[];
}

export interface Provider {
  id: number;
  clinicId: number;
  code: string; // "Provider 01"
  discipline: string;
  active: boolean;
}

export interface RosterDay {
  weekday: number; // 1..7
  start: string;
  end: string;
  breakStart?: string;
  breakEnd?: string;
}

export interface Roster {
  providerId: number;
  days: RosterDay[];
}

export interface Leave {
  id: number;
  providerId: number;
  startAt: string;
  endAt: string;
  status: "pending" | "applied";
  createdAt: string;
  createdBy: number;
  appliedAt?: string;
}

export interface Appointment {
  id: number;
  clinicId: number;
  serviceId: number;
  providerId: number;
  patientId: number;
  startAt: string;
  endAt: string;
  bookedAt: string;
  bookedBy: number | null;
  status: AppointmentStatus;
  arrivedAt?: string;
  seenAt?: string;
  statusAt?: string;
  statusBy?: number | null;
  cancelReason?: string;
  note?: string;
}

export interface HistoryEvent {
  id: number;
  appointmentId: number;
  at: string;
  byUserId: number | null;
  label: string;
  tone: Tone;
  detail?: string;
}

export interface Reminder {
  id: number;
  appointmentId: number;
  channel: Channel;
  createdAt: string;
  sendAt: string;
  status: ReminderStatus;
  attempts: number;
  changedAt?: string;
}

export type FollowUpReason = "no_show" | "late_cancelled" | "cancelled" | "provider_leave";

export interface FollowUp {
  id: number;
  appointmentId: number;
  clinicId: number;
  reason: FollowUpReason;
  addedAt: string;
  closedAt?: string;
  closeReason?: string;
  closedBy?: number | null;
}

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  clinicId: number | null;
  providerId: number | null;
  active: boolean;
  mustChangePassword: boolean;
  failedSignIns: number;
  lockedUntil: string | null;
  createdAt: string;
}

export interface AuditEvent {
  id: number;
  at: string;
  userId: number | null;
  action: string;
  entity: string;
  entityId: string | null;
  outcome: "allowed" | "denied";
  clinicId: number | null;
  detail?: Record<string, string | number | boolean | null>;
}

export interface PolicySettings {
  lateCancelHours: number;
  bookingWindowWeeks: number;
  noShowPromptMinutes: number;
  reminderChannel: Channel;
  reminderHours: number;
  reminderRetry: "none" | "once_1h" | "twice_1h";
  idleSignOutMinutes: number;
  lockAfterFailedSignIns: number;
}

export interface ScenarioAssumptions {
  /** Share of eligible appointments that get a reminder, 0..1. */
  reminderCoverage: number;
  reviewMinutes: number;
  walkInSlots: number;
  overbooking: boolean;
}

export interface ScenarioMetrics {
  noShowRate: number; // 0..1
  utilisation: number; // 0..1
  unusedHours: number;
  unservedRequests: number;
  meanWaitMinutes: number;
}

export interface ScenarioRun {
  id: number;
  number: number;
  createdAt: string;
  createdBy: number;
  createdByName?: string;
  assumptions: ScenarioAssumptions;
  baselineAssumptions: ScenarioAssumptions;
  baseline: ScenarioMetrics;
  result: ScenarioMetrics;
  baselinePeriod: string;
  data: string;
}

/* ------------------------------------------------------------------ views */

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  clinicId: number | null;
  clinicName: string | null;
  clinicShort: string | null;
  providerId: number | null;
  providerCode: string | null;
  mustChangePassword: boolean;
}

export interface LoginResult {
  token: string;
  user: SessionUser;
}

export interface ReminderInfo {
  channel: Channel;
  status: ReminderStatus;
  sendAt: string;
}

export interface AppointmentView {
  id: number;
  clinicId: number;
  clinicName: string;
  clinicShort: string;
  serviceId: number;
  serviceName: string;
  serviceShort: string;
  durationMinutes: number;
  providerId: number;
  providerCode: string;
  providerDiscipline: string;
  patientId: number;
  patientCode: string;
  startAt: string;
  endAt: string;
  bookedAt: string;
  bookedByName: string;
  status: AppointmentStatus;
  arrivedAt: string | null;
  seenAt: string | null;
  cancelReason: string | null;
  note: string | null;
  reminder: ReminderInfo | null;
}

export interface HistoryItem {
  at: string;
  label: string;
  by: string;
  tone: Tone;
  detail?: string;
}

export type SlotReason = "taken" | "roster" | "past" | "leave" | "reserved" | "window";

export interface SlotView {
  startAt: string;
  endAt: string;
  available: boolean;
  reason?: SlotReason;
}

export interface SlotsResponse {
  date: string;
  durationMinutes: number;
  rostered: boolean;
  slots: SlotView[];
}

export interface BookingResult {
  appointment: AppointmentView;
  reminder: { status: ReminderStatus; sendAt: string | null; reason: string | null };
  writes: { label: string; detail: string }[];
  location: string;
}

export interface ServiceView {
  id: number;
  clinicId: number;
  name: string;
  shortName: string;
  minutes: number;
  pending: ServiceDuration | null;
  active: boolean;
  providerIds: number[];
  providerCodes: string[];
}

export interface ProviderView extends Provider {
  accountName: string | null;
  offers: number[];
}

export interface ClinicView extends Clinic {
  providerCount: number;
  userCount: number;
}

export interface DashboardRow {
  appointment: AppointmentView;
  action: "check_in" | "mark_attended" | "record_outcome" | "view_history" | "rebook" | "view";
}

export interface DashboardToday {
  date: string;
  clinicName: string;
  clinicShort: string;
  providersRostered: number;
  bookableSlots: number;
  booked: number;
  unusedSlots: number;
  checkedIn: number;
  noShowRate12m: number;
  followUps: number;
  remindersDueTomorrow: number;
  capacityAtRisk: {
    hours: number;
    unusedSlots: number;
    estimatedNoShows: number;
    expectedToAttend: number;
  };
  providers: { id: number; code: string }[];
  rows: DashboardRow[];
}

export interface PatientMatch {
  patientId: number;
  patientCode: string;
  next: AppointmentView | null;
}

export interface PatientSearch {
  query: string;
  matches: PatientMatch[];
  nextFreeCode: string;
}

export interface PatientDetail {
  patientId: number;
  patientCode: string;
  upcoming: AppointmentView[];
  past: AppointmentView[];
}

export interface FollowUpView {
  id: number;
  reason: FollowUpReason;
  addedAt: string;
  appointment: AppointmentView;
}

export interface RemindersView {
  date: string;
  stats: { queued: number; sent: number; failed: number; coverage: number };
  rows: { id: number; patientCode: string; appointmentId: number; channel: Channel; sendAt: string; appointmentAt: string; status: ReminderStatus }[];
}

export interface CalendarBlock {
  id: number;
  day: string;
  startAt: string;
  endAt: string;
  label: string;
  patientCode: string;
  providerCode: string;
  status: AppointmentStatus;
}

export interface CalendarWeek {
  weekStart: string;
  clinicName: string;
  providerId: number | null;
  providers: { id: number; code: string }[];
  days: { date: string; open: boolean; booked: number; capacity: number }[];
  hours: number[];
  blocks: CalendarBlock[];
  reserved: { day: string; start: string; end: string }[];
  leave: { day: string; start: string; end: string }[];
}

export interface RosterView {
  provider: ProviderView;
  clinicName: string;
  providers: { id: number; code: string }[];
  weekStart: string;
  days: (RosterDay & { slots: number; working: boolean })[];
  leave: (Leave & { conflictCount: number })[];
}

export interface LeaveResult {
  leave: Leave;
  conflicts: AppointmentView[];
}

export type LeaveDecision = { type: "reassign"; providerId: number } | { type: "reschedule" };

export interface LeaveConflicts {
  leave: Leave;
  provider: ProviderView;
  conflicts: {
    appointment: AppointmentView;
    options: { providerId: number; providerCode: string }[];
  }[];
}

export interface KpiValues {
  eligible: number;
  scheduled: number;
  noShowRate: number;
  utilisation: number;
  unusedHours: number;
  cancellationRate: number;
  medianLeadDays: number;
  averageDelayMinutes: number;
}

export interface KpiResponse {
  periodLabel: string;
  from: string;
  to: string;
  clinics: number[];
  service: string;
  provider: number | null;
  weekday: number | null;
  lead: string;
  /** Providers at the selected clinics, for the provider filter. */
  providers: { id: number; clinicId: number; code: string }[];
  totals: KpiValues;
  perClinic: { clinicId: number; name: string; shortName: string; kpi: KpiValues }[];
  byWeekday: { weekday: string; rate: number; eligible: number }[];
  byMonth: { month: string; label: string; rates: Record<number, number | null> }[];
}

export interface BreakdownResponse {
  periodLabel: string;
  from: string;
  to: string;
  clinicId: number;
  clinicName: string;
  service: string;
  totals: KpiValues & { appointments: number };
  byProvider: { providerId: number; code: string; appointments: number; noShowRate: number; utilisation: number; unusedHours: number }[];
  byLead: { band: string; share: number; rate: number; eligible: number }[];
}

export interface ScenarioBaseline {
  assumptions: ScenarioAssumptions;
  metrics: ScenarioMetrics;
  periodLabel: string;
}

export interface SessionsView {
  date: string;
  provider: { id: number; code: string; discipline: string };
  hours: { start: string; end: string } | null;
  stats: { booked: number; seen: number; freeSlots: number };
  rows: ({ kind: "appointment"; appointment: AppointmentView; canMarkAttended: boolean } | { kind: "free"; startAt: string; endAt: string })[];
}

export interface AttendanceView {
  date: string;
  needsOutcome: AppointmentView[];
  recorded: AppointmentView[];
}

export interface UserView extends User {
  clinicName: string | null;
  clinicShort: string | null;
  providerCode: string | null;
}

export interface PermissionRow {
  permission: string;
  label: string;
  roles: Role[];
}

export interface AuditView extends AuditEvent {
  userName: string;
}

export interface SettingsChange {
  at: string;
  by: string;
  label: string;
  from: string;
  to: string;
}
