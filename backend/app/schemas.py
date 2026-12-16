"""Request and response shapes.

Field names mirror frontend/src/lib/types.ts exactly (camelCase), so the OpenAPI document at
/docs is the contract the web interface is written against.
"""
from __future__ import annotations

from typing import Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field

Role = Literal["reception", "clinic_manager", "provider", "administrator"]
AppointmentStatus = Literal["booked", "arrived", "attended", "cancelled", "late_cancelled", "no_show"]
ReminderStatus = Literal["queued", "sent", "failed", "skipped", "withdrawn"]
Channel = Literal["sms", "email"]
Tone = Literal["teal", "amber", "red", "grey", "solid"]
FollowUpReason = Literal["no_show", "late_cancelled", "cancelled", "provider_leave"]
SlotReason = Literal["taken", "roster", "past", "leave", "reserved", "window"]


class Model(BaseModel):
    # populate_by_name: "from" is a Python keyword, so those fields are from_ with an alias.
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


# ---------------------------------------------------------------- reference data

class Clinic(Model):
    id: int
    name: str
    shortName: str
    timezone: str
    openDays: list[int]
    opens: str
    closes: str
    walkInSlots: int
    walkInStart: str
    walkInEnd: str


class ClinicView(Clinic):
    providerCount: int
    userCount: int


class Provider(Model):
    id: int
    clinicId: int
    code: str
    discipline: str
    active: bool


class ProviderView(Provider):
    accountName: Optional[str] = None
    offers: list[int]


class ServiceView(Model):
    id: int
    clinicId: int
    name: str
    shortName: str
    minutes: int
    pending: Optional[dict[str, Any]] = None
    active: bool
    providerIds: list[int]
    providerCodes: list[str]


class PolicySettings(Model):
    lateCancelHours: int
    bookingWindowWeeks: int
    noShowPromptMinutes: int
    reminderChannel: Channel
    reminderHours: int
    reminderRetry: Literal["none", "once_1h", "twice_1h"]
    idleSignOutMinutes: int
    lockAfterFailedSignIns: int


# ---------------------------------------------------------------- sessions

class SessionUser(Model):
    id: int
    name: str
    email: str
    role: Role
    clinicId: Optional[int] = None
    clinicName: Optional[str] = None
    clinicShort: Optional[str] = None
    providerId: Optional[int] = None
    providerCode: Optional[str] = None
    mustChangePassword: bool


class LoginIn(Model):
    email: Optional[str] = None
    password: Optional[str] = None


class PasswordIn(Model):
    currentPassword: Optional[str] = None
    newPassword: Optional[str] = None


class LoginResult(Model):
    token: str
    user: SessionUser


class DemoAccount(Model):
    email: str
    name: str
    role: Role
    clinic: str


class DemoAccounts(Model):
    password: str
    accounts: list[DemoAccount]


# ---------------------------------------------------------------- appointments

class ReminderInfo(Model):
    channel: Channel
    status: ReminderStatus
    sendAt: str


class AppointmentView(Model):
    id: int
    clinicId: int
    clinicName: str
    clinicShort: str
    serviceId: int
    serviceName: str
    serviceShort: str
    durationMinutes: int
    providerId: int
    providerCode: str
    providerDiscipline: str
    patientId: int
    patientCode: str
    startAt: str
    endAt: str
    bookedAt: str
    bookedByName: str
    status: AppointmentStatus
    arrivedAt: Optional[str] = None
    seenAt: Optional[str] = None
    cancelReason: Optional[str] = None
    note: Optional[str] = None
    reminder: Optional[ReminderInfo] = None


class HistoryItem(Model):
    at: str
    label: str
    by: str
    tone: Tone
    detail: Optional[str] = None


class SlotView(Model):
    startAt: str
    endAt: str
    available: bool
    reason: Optional[SlotReason] = None


class SlotsResponse(Model):
    date: str
    durationMinutes: int
    rostered: bool
    slots: list[SlotView]


class BookingIn(Model):
    serviceId: Optional[Any] = None
    providerId: Optional[Any] = None
    patientId: Optional[Any] = None
    patientCode: Optional[str] = None
    startAt: Optional[str] = None
    queueReminder: Optional[bool] = True
    channel: Optional[str] = None
    followUpId: Optional[Any] = None


class BookingReminder(Model):
    status: ReminderStatus
    sendAt: Optional[str] = None
    reason: Optional[str] = None


class Write(Model):
    label: str
    detail: str


class BookingResult(Model):
    appointment: AppointmentView
    reminder: BookingReminder
    writes: list[Write]
    location: str


class RescheduleIn(Model):
    providerId: Optional[Any] = None
    startAt: Optional[str] = None


class CancelIn(Model):
    reason: Optional[str] = None
    note: Optional[str] = None
    addFollowUp: Optional[Any] = None


class OutcomeIn(Model):
    outcome: Optional[str] = None
    note: Optional[str] = None
    override: Optional[Any] = None


class OutcomeResult(Model):
    appointment: AppointmentView
    history: list[HistoryItem]


# ---------------------------------------------------------------- reception screens

class DashboardRow(Model):
    appointment: AppointmentView
    action: Literal["check_in", "mark_attended", "record_outcome", "view_history", "rebook", "view"]


class CapacityAtRisk(Model):
    hours: float
    unusedSlots: int
    estimatedNoShows: int
    expectedToAttend: int


class CodeRef(Model):
    id: int
    code: str


class DashboardToday(Model):
    date: str
    clinicName: str
    clinicShort: str
    providersRostered: int
    bookableSlots: int
    booked: int
    unusedSlots: int
    checkedIn: int
    noShowRate12m: float
    followUps: int
    remindersDueTomorrow: int
    capacityAtRisk: CapacityAtRisk
    providers: list[CodeRef]
    rows: list[DashboardRow]


class PatientMatch(Model):
    patientId: int
    patientCode: str
    next: Optional[AppointmentView] = None


class PatientSearch(Model):
    query: str
    matches: list[PatientMatch]
    nextFreeCode: str


class PatientDetail(Model):
    patientId: int
    patientCode: str
    upcoming: list[AppointmentView]
    past: list[AppointmentView]


class PatientCreated(Model):
    patientId: int
    patientCode: str


class FollowUpView(Model):
    id: int
    reason: FollowUpReason
    addedAt: str
    appointment: AppointmentView


class CloseIn(Model):
    reason: Optional[str] = None


class Ok(Model):
    ok: bool = True


class AttendanceView(Model):
    date: str
    needsOutcome: list[AppointmentView]
    recorded: list[AppointmentView]


class ReminderStats(Model):
    queued: int
    sent: int
    failed: int
    coverage: float


class ReminderRow(Model):
    id: int
    patientCode: str
    appointmentId: int
    channel: Channel
    sendAt: str
    appointmentAt: str
    status: ReminderStatus


class RemindersView(Model):
    date: str
    stats: ReminderStats
    rows: list[ReminderRow]


class RequeueIn(Model):
    clinic: Optional[Any] = None


class Requeued(Model):
    requeued: int


class CalendarBlock(Model):
    id: int
    day: str
    startAt: str
    endAt: str
    label: str
    patientCode: str
    providerCode: str
    status: AppointmentStatus


class CalendarDay(Model):
    date: str
    open: bool
    booked: int
    capacity: int


class DayWindow(Model):
    day: str
    start: str
    end: str


class CalendarWeek(Model):
    weekStart: str
    clinicName: str
    providerId: Optional[int] = None
    providers: list[CodeRef]
    days: list[CalendarDay]
    hours: list[int]
    blocks: list[CalendarBlock]
    reserved: list[DayWindow]
    leave: list[DayWindow]


class SessionProvider(Model):
    id: int
    code: str
    discipline: str


class SessionHours(Model):
    start: str
    end: str


class SessionStats(Model):
    booked: int
    seen: int
    freeSlots: int


class SessionAppointmentRow(Model):
    kind: Literal["appointment"]
    appointment: AppointmentView
    canMarkAttended: bool


class SessionFreeRow(Model):
    kind: Literal["free"]
    startAt: str
    endAt: str


class SessionsView(Model):
    date: str
    provider: SessionProvider
    hours: Optional[SessionHours] = None
    stats: SessionStats
    rows: list[Union[SessionAppointmentRow, SessionFreeRow]]


# ---------------------------------------------------------------- manager screens

class ServiceIn(Model):
    clinicId: Optional[Any] = None
    name: Optional[str] = None
    minutes: Optional[Any] = None
    effectiveFrom: Optional[str] = None
    providerIds: Optional[list[Any]] = None
    active: Optional[Any] = None


class Created(Model):
    id: int


class ClinicHoursIn(Model):
    openDays: Optional[list[Any]] = None
    opens: Optional[str] = None
    closes: Optional[str] = None
    walkInSlots: Optional[Any] = None
    walkInStart: Optional[str] = None
    walkInEnd: Optional[str] = None


class RosterDayIn(Model):
    weekday: Any
    start: Optional[str] = None
    end: Optional[str] = None
    breakStart: Optional[str] = None
    breakEnd: Optional[str] = None


class RosterIn(Model):
    days: list[RosterDayIn] = []


class RosterDayView(Model):
    weekday: int
    start: str
    end: str
    breakStart: Optional[str] = None
    breakEnd: Optional[str] = None
    slots: int
    working: bool


class Leave(Model):
    id: int
    providerId: int
    startAt: str
    endAt: str
    status: Literal["pending", "applied"]
    createdAt: str
    createdBy: Optional[int] = None
    appliedAt: Optional[str] = None


class LeaveWithConflicts(Leave):
    conflictCount: int


class RosterView(Model):
    provider: ProviderView
    clinicName: str
    providers: list[CodeRef]
    weekStart: str
    days: list[RosterDayView]
    leave: list[LeaveWithConflicts]


class LeaveIn(Model):
    startAt: Optional[str] = None
    endAt: Optional[str] = None


class LeaveResult(Model):
    leave: Leave
    conflicts: list[AppointmentView]


class ReassignOption(Model):
    providerId: int
    providerCode: str


class LeaveConflict(Model):
    appointment: AppointmentView
    options: list[ReassignOption]


class LeaveConflicts(Model):
    leave: Leave
    provider: ProviderView
    conflicts: list[LeaveConflict]


class LeaveApplyIn(Model):
    decisions: dict[str, dict[str, Any]] = {}


class LeaveApplied(Model):
    leave: Leave
    applied: int


class KpiValues(Model):
    eligible: int
    scheduled: int
    noShowRate: float
    utilisation: float
    unusedHours: float
    cancellationRate: float
    medianLeadDays: float
    averageDelayMinutes: float


class ClinicKpi(Model):
    clinicId: int
    name: str
    shortName: str
    kpi: KpiValues


class WeekdayRate(Model):
    weekday: str
    rate: float
    eligible: int


class MonthRates(Model):
    month: str
    label: str
    rates: dict[int, Optional[float]]


class KpiProvider(Model):
    id: int
    clinicId: int
    code: str


class KpiResponse(Model):
    periodLabel: str
    from_: str = Field(alias="from")
    to: str
    clinics: list[int]
    service: str
    provider: Optional[int]
    weekday: Optional[int]
    lead: str
    providers: list[KpiProvider]
    totals: KpiValues
    perClinic: list[ClinicKpi]
    byWeekday: list[WeekdayRate]
    byMonth: list[MonthRates]


class KpiTotals(KpiValues):
    appointments: int


class ProviderKpi(Model):
    providerId: int
    code: str
    appointments: int
    noShowRate: float
    utilisation: float
    unusedHours: float


class LeadBand(Model):
    band: str
    share: float
    rate: float
    eligible: int


class BreakdownResponse(Model):
    periodLabel: str
    from_: str = Field(alias="from")
    to: str
    clinicId: int
    clinicName: str
    service: str
    totals: KpiTotals
    byProvider: list[ProviderKpi]
    byLead: list[LeadBand]


class ScenarioAssumptions(Model):
    reminderCoverage: float
    reviewMinutes: int
    walkInSlots: int
    overbooking: bool


class ScenarioMetrics(Model):
    noShowRate: float
    utilisation: float
    unusedHours: float
    unservedRequests: float
    meanWaitMinutes: float


class ScenarioBaseline(Model):
    assumptions: ScenarioAssumptions
    metrics: ScenarioMetrics
    periodLabel: str


class ScenarioIn(Model):
    reminderCoverage: Optional[Any] = None
    reviewMinutes: Optional[Any] = None
    walkInSlots: Optional[Any] = None
    overbooking: Optional[Any] = None


class ScenarioRun(Model):
    id: int
    number: int
    createdAt: str
    createdBy: int
    createdByName: Optional[str] = None
    assumptions: ScenarioAssumptions
    baselineAssumptions: ScenarioAssumptions
    baseline: ScenarioMetrics
    result: ScenarioMetrics
    baselinePeriod: str
    data: str


# ---------------------------------------------------------------- administration

class UserView(Model):
    id: int
    name: str
    email: str
    role: Role
    clinicId: Optional[int] = None
    providerId: Optional[int] = None
    active: bool
    mustChangePassword: bool
    failedSignIns: int
    lockedUntil: Optional[str] = None
    createdAt: str
    clinicName: Optional[str] = None
    clinicShort: Optional[str] = None
    providerCode: Optional[str] = None


class UserIn(Model):
    name: Optional[str] = None
    email: Optional[str] = None
    role: Optional[str] = None
    clinicId: Optional[Any] = None
    providerId: Optional[Any] = None


class UserCreated(Model):
    user: UserView
    oneTimePassword: str


class OneTimePassword(Model):
    oneTimePassword: str


class PermissionRow(Model):
    permission: str
    label: str
    roles: list[Role]


class NewClinicIn(Model):
    name: Optional[str] = None
    opens: Optional[str] = None
    closes: Optional[str] = None
    openDays: Optional[list[Any]] = None


class NewProviderIn(Model):
    clinicId: Optional[Any] = None
    discipline: Optional[str] = None


class SettingsSaved(Model):
    settings: PolicySettings
    changed: list[str]


class SettingsChange(Model):
    at: str
    by: str
    label: str
    from_: str = Field(alias="from")
    to: str


class AuditView(Model):
    id: int
    at: str
    userId: Optional[int] = None
    action: str
    entity: str
    entityId: Optional[str] = None
    outcome: Literal["allowed", "denied"]
    clinicId: Optional[int] = None
    detail: Optional[dict[str, Any]] = None
    userName: str


class Health(Model):
    status: str
    now: str
    database: str
    demoTools: bool
    seededFor: Optional[str] = None
