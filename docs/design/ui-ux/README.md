# HACMS UI/UX screens

The 28 interface designs for HACMS, one image per screen, with what each screen does and which part of the
Assessment 2 diagrams it covers. These designs are the basis for the front end built in Next.js.

![All 28 screens](screens/00-overview.png)

- **Synthetic data only.** Every name, patient reference and number in these images is fictional.
- **Width.** Each screen was rendered at 1280 px, the reference width. All screens are fluid layouts, and the menu stacks on a phone.
- **Source.** The editable design canvas is a Claude artifact owned by the team leader: [HACMS — UI/UX screens](https://claude.ai/artifact/WJ8KSCADNjXVwnXG2aCiGM). Ask the team leader for access.
- **Build notes.** Routes, API calls, business rules and the data-model changes the screens need are in [screen-inventory.md](screen-inventory.md).

## Design language

| Element | Choice |
|---|---|
| Headings | Space Grotesk, 600 |
| Body text | Inter, 400 to 600 |
| Codes, times and numbers | IBM Plex Mono |
| Ground and ink | `#F6F4F0` page, `#1A1915` text and side menu |
| Accent | Teal `#0B5C52` for primary actions and the selected menu item |
| Status colours | Teal for booked and allowed, amber `#8A5A04` for late and pending, red `#A32018` for no-show and denied |
| Layout | 236 px dark side menu, 12-column content grid, white cards with a 14 px radius |

Status is never shown by colour alone: every pill also carries a word.

## Screens

| # | Screen | Role |
|---|---|---|
| 01–12 | [Reception](#reception) | Reception staff |
| 13–20 | [Clinic manager](#clinic-manager) | Clinic manager |
| 21 | [Healthcare provider](#healthcare-provider) | Provider |
| 22–26 | [System administrator](#system-administrator) | Administrator |
| 27–28 | [Shared states](#shared-states) | All roles |

### Reception

#### 01 Sign in
![Sign in](screens/01-sign-in.png)

Email and password sign-in. The token the server returns carries the user's role and clinic, and every
request is checked against it. An administrator resets forgotten passwords, because no real email is sent.
*Covers: Figure 1, authentication; Figure A3, check token and role.*

#### 02 Operational dashboard
![Operational dashboard](screens/02-operational-dashboard.png)

Today at a glance: bookings, unused slots, check-ins, no-show rate, follow-ups and reminders due, plus the
capacity at risk today. The daily queue has an inline **Check in** button; a patient reference opens the
appointment.
*Covers: Table 2, operational dashboard; Figure A2, check in patient; Scenario 3.*

#### 03 New booking
![New booking](screens/03-new-booking.png)

Choose a fictional patient reference, service, provider and date, then a free slot. Taken slots are greyed
out. The summary shows the booking before it is confirmed.
*Covers: Figure A2, search free slots; Figure A3, submit booking form.*

#### 04 Booking rejected (409)
![Booking rejected](screens/04-booking-rejected.png)

Another booking took the slot a moment earlier. Nothing is saved and the slot list refreshes. The database
exclusion constraint, not form validation, guarantees this.
*Covers: Scenario 1; Figure A3, 409 Conflict branch.*

#### 05 Booking confirmed (201)
![Booking confirmed](screens/05-booking-confirmed.png)

The confirmation, with the three records written in one transaction: the appointment, its status history
and the audit entry. It also shows the reminder decision; a reminder is skipped and logged when the
appointment is under 48 hours away.
*Covers: Figure A3, 201 Created branch; Figure A2, save booking and queue reminder.*

#### 06 Patients
![Patients](screens/06-patients.png)

Find a fictional patient reference, see the upcoming and past appointments, book for them, or create a new
reference. No names, birth dates or contact details are stored.
*Covers: Figure A1, Patient.*

#### 07 Appointment details
![Appointment details](screens/07-appointment-details.png)

One appointment's details, append-only status history and the actions open before the day: reschedule or
cancel. Check-in opens on the day itself.
*Covers: Figure A2, reschedule or cancel before the day.*

#### 08 Reschedule
![Reschedule](screens/08-reschedule.png)

Move an appointment to a new free slot. The old slot is released and the new one taken in one transaction,
and the reminder moves with it.
*Covers: Figure A2, reschedule (back to search).*

#### 09 Cancel appointment
![Cancel appointment](screens/09-cancel-appointment.png)

Shows the notice given and whether the result is **Cancelled** (24 hours or more) or **Late cancelled**. The
slot reopens, the queued reminder is withdrawn, and the patient can be added to the follow-up list.
*Covers: Figure A2, cancel; brief rule that cancellations and no-shows stay distinct.*

#### 10 Follow-up list
![Follow-up list](screens/10-follow-up-list.png)

No-shows, late cancellations, cancellations and leave moves that still need rebooking. Each item is rebooked
or closed with a reason.
*Covers: Table 2, outstanding follow-up actions.*

#### 11 Attendance and outcomes
![Attendance and outcomes](screens/11-attendance-and-outcomes.png)

Record attended, no-show, cancelled or late cancelled, with the timestamped history. Attended cannot be
recorded before the start time without an override and a reason.
*Covers: Scenario 3; Figure A2, record no-show or late cancellation.*

#### 12 Reminder queue
![Reminder queue](screens/12-reminder-queue.png)

The simulated SMS and email queue with each reminder's status. No message reaches a real person.
*Covers: Table 2, reminder workflow; Figure A4, simulated reminders.*

### Clinic manager

#### 13 Calendar
![Calendar](screens/13-calendar.png)

Week view of booked, reserved and unused slots for the clinic. Appointment blocks open their details.
*Covers: Figure 1, booking calendar; Table 2, calendar and daily queue.*

#### 14 Provider availability
![Provider availability](screens/14-provider-availability.png)

A provider's weekly pattern and leave. Adding leave over booked appointments raises a warning instead of
deleting anything.
*Covers: Scenario 2; Figure A1, Roster.*

#### 15 Resolve leave conflicts
![Resolve leave conflicts](screens/15-resolve-leave-conflicts.png)

A decision for each appointment inside the leave: reassign to a free provider or reschedule. The leave
applies only when every appointment has a decision.
*Covers: Scenario 2; objective O2.*

#### 16 Services and slot capacity
![Services and slot capacity](screens/16-services-and-slot-capacity.png)

Service lengths, which providers offer each service, clinic hours and walk-in slots held each day. Length
changes apply to new bookings only.
*Covers: Figure A1, Service; Table 2, availability and scheduling.*

#### 17 Management analytics
![Management analytics](screens/17-management-analytics.png)

No-show rate, utilisation, unused capacity, cancellation rate, median lead time and average delay. The clinic
chips allow any two clinics to be compared on the same definitions.
*Covers: Scenario 4; Table 2, management analytics.*

#### 18 Provider and lead-time breakdown
![Provider and lead-time breakdown](screens/18-provider-and-lead-time-breakdown.png)

Drill-down by provider and by booking lead time. Aggregates only: there are no individual patient risk
scores.
*Covers: Table 2, metrics by provider and booking lead time.*

#### 19 Capacity planning
![Capacity planning](screens/19-capacity-planning.png)

What-if levers for reminder coverage, appointment length, reserved slots and simulated overbooking,
compared with the baseline. Every result is labelled an estimate.
*Covers: Scenario 5; Figure 1, what-if screens.*

#### 20 Saved scenarios
![Saved scenarios](screens/20-saved-scenarios.png)

Every what-if run, stored with its assumptions so any result can be reproduced and reopened.
*Covers: Scenario 5; objective O4.*

### Healthcare provider

#### 21 Provider: my sessions
![Provider: my sessions](screens/21-provider-my-sessions.png)

The provider's own sessions only, without unnecessary patient detail. **Mark attended** appears for an
arrived patient once the consultation has started.
*Covers: Figure A2, provider records attended; Figure A4, daily schedule and attendance outcomes.*

### System administrator

#### 22 Users and roles
![Users and roles](screens/22-users-and-roles.png)

Accounts across all clinics and the role-permission matrix that the API enforces on every request.
*Covers: Figure A4, users and roles; Table 2, administration and audit.*

#### 23 Add or edit user
![Add or edit user](screens/23-add-or-edit-user.png)

Role, clinic and, for providers, the linked provider record. The edit version adds Reset password and
Disable account.
*Covers: Figure A1, User.*

#### 24 Clinics and providers
![Clinics and providers](screens/24-clinics-and-providers.png)

Master data: clinics with opening hours, providers and the accounts they sign in with. A new clinic is
configuration, not code.
*Covers: Figure A1, Clinic and Provider; Table 2, master data.*

#### 25 Policy settings
![Policy settings](screens/25-policy-settings.png)

Late-cancellation notice, booking window, reminder timing, and sign-in rules. The KPI definitions are shown
read-only, because they are fixed in SQL views. Recent changes link to the audit log.
*Covers: Figure A4, settings; Table 2, policy settings.*

#### 26 Audit log
![Audit log](screens/26-audit-log.png)

Every permission decision and configuration change, with denied actions highlighted.
*Covers: Scenario 6; Figure 1, audit logging.*

### Shared states

#### 27 Access denied (403)
![Access denied](screens/27-access-denied.png)

A request outside the user's clinic or role is refused and logged. The message reveals nothing about the
record. A session that has ended returns to Sign in with its own message (401).
*Covers: Scenario 6; Figure A3, check token and role.*

#### 28 Empty, loading and error states
![Empty, loading and error states](screens/28-empty-loading-and-error-states.png)

Shared patterns for an empty queue, a search with no match, no data for a filter, loading, a failed load and
field errors on a form.
*Covers: brief non-functional requirement for understandable error and empty-state messages.*
