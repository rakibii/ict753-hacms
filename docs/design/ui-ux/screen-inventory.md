# HACMS screen inventory: build notes

What the front end and API need for each screen in [README.md](README.md). Routes are proposed Next.js paths and
API calls are proposed FastAPI endpoints: a starting point for the API specification, not final names.

## Routes and API calls

| # | Screen | Role | Route | Main API calls |
|---|---|---|---|---|
| 01 | Sign in | All | `/login`, `/password` | `POST /auth/login`; `POST /auth/password` |
| 02 | Operational dashboard | Reception | `/dashboard` | `GET /dashboard/today`; `POST /appointments/{id}/check-in` |
| 03 | New booking | Reception | `/bookings/new` | `GET /slots?service&provider&date`; `POST /appointments` |
| 04 | Booking rejected | Reception | `/bookings/new` (409 state) | `POST /appointments` returns 409; refresh `GET /slots` |
| 05 | Booking confirmed | Reception | `/appointments/{id}/confirmed` | `GET /appointments/{id}` |
| 06 | Patients | Reception | `/patients` | `GET /patients?q=`; `POST /patients` |
| 07 | Appointment details | Reception | `/appointments/{id}` | `GET /appointments/{id}`; `GET /appointments/{id}/history` |
| 08 | Reschedule | Reception | `/appointments/{id}/reschedule` | `GET /slots`; `POST /appointments/{id}/reschedule` (201 or 409) |
| 09 | Cancel appointment | Reception | `/appointments/{id}/cancel` | `POST /appointments/{id}/cancel` |
| 10 | Follow-up list | Reception | `/follow-ups` | `GET /follow-ups`; `POST /follow-ups/{id}/close` |
| 11 | Attendance and outcomes | Reception, manager | `/appointments/{id}/outcome` | `POST /appointments/{id}/outcome` |
| 12 | Reminder queue | Reception, admin | `/reminders` | `GET /reminders`; `POST /reminders/requeue` |
| 13 | Calendar | Manager, reception | `/calendar` | `GET /calendar?week=` |
| 14 | Provider availability | Manager | `/rosters/{providerId}` | `GET`, `PUT /providers/{id}/roster`; `POST /providers/{id}/leave` |
| 15 | Resolve leave conflicts | Manager | `/rosters/leave/{leaveId}` | `GET /leave/{id}/conflicts`; `POST /leave/{id}/apply` |
| 16 | Services and slot capacity | Manager | `/services` | `GET`, `POST`, `PATCH /services`; `PATCH /clinics/{id}/hours` |
| 17 | Management analytics | Manager | `/analytics` | `GET /kpis?clinics&service&provider&weekday&lead&period`; `GET /kpis/export.csv` |
| 18 | Provider and lead-time breakdown | Manager | `/analytics/breakdown` | `GET /kpis/breakdown?by=provider` or `by=lead_time` |
| 19 | Capacity planning | Manager | `/capacity` | `POST /scenarios` (runs and saves) |
| 20 | Saved scenarios | Manager | `/capacity/scenarios` | `GET /scenarios`; `GET /scenarios/{id}` |
| 21 | Provider: my sessions | Provider | `/my-sessions` | `GET /me/sessions?date=`; `POST /appointments/{id}/outcome` |
| 22 | Users and roles | Administrator | `/admin/users` | `GET /users`; `GET /roles/permissions` |
| 23 | Add or edit user | Administrator | `/admin/users/new`, `/admin/users/{id}` | `POST`, `PATCH /users`; `POST /users/{id}/reset-password`; `POST /users/{id}/disable` |
| 24 | Clinics and providers | Administrator | `/admin/clinics` | `GET`, `POST /clinics`; `GET`, `POST /providers` |
| 25 | Policy settings | Administrator | `/admin/settings` | `GET`, `PATCH /settings` |
| 26 | Audit log | Administrator | `/admin/audit` | `GET /audit?outcome&user`; `GET /audit/export.csv` |
| 27 | Access denied | All | `/403`; a 401 returns to `/login` with a message | any request answered 403 or 401 |
| 28 | Empty, loading and error states | All | shared components | none |

The side menu is filtered by role in code. The designs show reception and manager items together so they
can be reviewed in one place.

## Business rules the screens assume

The API enforces each rule; the screens only show it.

- No overlapping appointments for one provider. A database exclusion constraint rejects the second booking with 409.
- Attended cannot be recorded before the scheduled start without an override and a reason.
- Cancelling 24 hours or more before the start records **Cancelled**; less records **Late cancelled**. The notice period is a policy setting.
- Reminders are queued 48 hours ahead, skipped and logged when the booking is closer, withdrawn on cancellation, and never delivered.
- A change to a service's length applies to new bookings only.
- Leave stays pending until every conflicting appointment has a decision. Nothing is deleted.
- Overbooking exists only as a labelled simulation.
- Analytics show aggregates only, with no individual patient risk scores.
- A 403 page names no details of the record. A 401 returns the user to Sign in with "Your session ended. Sign in again to continue."

## Data-model additions

The screens need these changes to the class diagram (proposal Figure A1) and to the migrations.

| Addition | Needed by |
|---|---|
| `users.provider_id`, nullable link to `providers` | A provider account sees only its own sessions; Figure A1 has no link between User and Provider |
| `provider_services` link table | Which providers offer each service (16, 15) |
| `leave`: provider, start, end, status pending or applied | Leave with conflict resolution; a roster holds only the weekly pattern (14, 15) |
| Clinic open days and hours | The manager edits clinic hours (16) |
| `services.clinic_id`, `active`, `effective_from` | Length changes apply to new bookings only (16) |
| Reserved walk-in capacity per clinic | Held slots on the calendar (16, 13) |
| Appointment status values and `cancel_reason` | booked, arrived, attended, cancelled, late_cancelled, no_show (02, 09) |
| `attendance_events.user_id` and `note` | History shows who made each change; the attended override needs a reason |
| `follow_ups`: appointment, reason, added, closed, close reason | Follow-up list (10) |
| Reminder status values | queued, sent, failed, skipped, withdrawn (05, 09, 12) |
| `policy_settings`: key, value, changed by, changed at | Policy settings and its change history (25) |
| `scenario_runs`: assumptions, baseline period, results, run by, run at | Saved scenarios, objective O4 (20) |
| A booking-request or demand record | The unserved-demand estimate (19) |
| `users.is_active`, `must_change_password`, `failed_sign_ins`, `locked_until` | Add or edit user, sign-in rules (23, 25) |
| `audit_events.outcome` (allowed or denied) and `clinic_id` | Audit log filters, access denied (26, 27) |

## Decisions to confirm

1. **Eligible appointments for the no-show rate.** The design assumes attended, no-show and late-cancelled appointments, and leaves out cancellations made with notice.
2. **Average delay.** It needs the time a patient was seen. Either add a Start consultation action for providers, or measure from check-in to Mark attended.
3. **Unserved demand.** It needs a demand source in the seed data, such as booking requests with no slot offered within 14 days.
4. **Default policy values.** 24-hour late-cancellation notice, 48-hour reminders, 12-week booking window, sign-out after 30 idle minutes, lock after 5 failed sign-ins.

## Not designed, on purpose

- Seed-data and KPI check scripts are command-line tools with no screen.
- Could items (predictive no-show model, waitlist, calendar export) get screens only if time allows after the core workflow.
- Out of scope in the proposal: a patient portal, real email or SMS, and billing.
