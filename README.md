# HACMS — Healthcare Appointment and Capacity Management System

ICT753 Industry Project (capstone), King's Own Institute, Trimester 3 2026 (T326) — Project 03.

A web-based system that records the full appointment lifecycle for a multi-clinic healthcare
provider, enforces role-based access, and turns the resulting data into consistent no-show and
utilisation measures with a what-if engine for reminder and capacity policies.

> **Synthetic data only.** This is a simulated operational system built for assessment. It holds no
> real patient data, connects to no clinical or practice-management system, and sends no real email
> or SMS.

## The problem

Appointment slots are perishable: once the time passes unused, that capacity is gone. A systematic
review of 105 studies put the average no-show rate at about 23%, and an Australian study projected
annual costs of up to A$114,827 for a single physiotherapy outpatient clinic. Our client cannot
measure or manage its capacity because no single system records each appointment from booking to
outcome, so managers cannot evaluate reminder or overbooking policies before adopting them.

## Modules

| Module | Main users | What it provides |
|---|---|---|
| Appointment booking | Reception | Book, reschedule, cancel and check in; rejects double-bookings and invalid slots |
| Availability and scheduling | Clinic manager | Rosters, hours, breaks, service durations, slot capacity, daily queue |
| Attendance and outcomes | Reception, provider | Attended / cancelled / late-cancelled / no-show with timestamped status history |
| Reminder workflow | System | Simulated email and SMS queue with reminder status |
| Operational dashboard | Reception, manager | Today's appointments, expected demand, unused slots, follow-up actions |
| Management analytics | Clinic manager | No-show and utilisation metrics by clinic, service, provider, weekday, lead time |
| Capacity planning | Clinic manager | Baseline compared with changes to reminders, appointment length, reserved slots, overbooking |
| Administration and audit | Administrator | Accounts, roles, master data, policy settings, audit log |

## Technology stack

| Layer | Choice |
|---|---|
| Web interface | React (Next.js) with Chart.js |
| Application services | Python FastAPI REST API |
| Database | PostgreSQL with Alembic migrations |
| Analytics | SQL views and Python (pandas) |
| Delivery | GitHub, GitHub Actions, Docker Compose, Figma |

Three design rules apply throughout:

1. Role-based authorisation is enforced in the API, not only in the interface.
2. Booking and status changes are written to append-only history and audit tables.
3. Every KPI has one documented definition, used by every dashboard.

## Repository layout

```
backend/     FastAPI services, booking rules, RBAC
frontend/    React (Next.js) screens
database/    schema migrations and the synthetic seed-data generator
docs/
  proposal/     Assessment 2 — project proposal
  design/       Assessment 3 — design and prototype, diagrams
  meetings/     weekly meeting minutes (template included)
  weekly-logs/  individual weekly activity logs
.github/     CI workflow and pull request template
```

## Team

| Member | Lead role | Backup for |
|---|---|---|
| Ashikur Jaman Rakib (20034084) — team leader | Project manager; data and security lead | Front end |
| Khandaker Inzamamul Haque (20034584) | Back-end and quality lead | Data and security |
| Shariar Islam (20035043) | Business analyst and front-end lead | Back end |

Each member contributes an equal share of the work and backs up another role, so no single person
holds critical knowledge.

## How we work

- **Method.** Hybrid: assessment dates are fixed milestones; work between them runs in two-week
  Scrum-style sprints with a prioritised backlog, sprint planning, a supervisor review and a
  retrospective.
- **Board.** Tasks live on the GitHub Projects board, each with an owner, a due date and a status.
- **Branches.** `main` stays releasable. Work happens on `feature/<short-name>` branches.
- **Definition of done.** Another member has reviewed the pull request, the automated tests pass,
  and the documentation is updated.
- **Meetings.** One online team meeting each week plus the weekly tutorial. Minutes go in
  `docs/meetings/` within 24 hours, using the template in that folder.
- **Logs.** Each member commits their own weekly activity log to `docs/weekly-logs/`.

## Schedule

Twelve teaching weeks, 26 October 2026 to 29 January 2027. The 21 December – 3 January break is held
as a buffer, not planned as working time.

| Milestone | Due |
|---|---|
| Assessment 2 — Project proposal | Week 4, 16 November 2026 |
| Assessment 3 — Design and prototype | Week 8, 14 December 2026 |
| Assessment 4 — Project report | Week 11, 18 January 2027 |
| Assessment 5 — Presentation and demonstration | Week 12, 25 January 2027 |

## Academic integrity

Coursework for ICT753 at King's Own Institute. Generative AI may be used for brainstorming,
language polishing and formatting, and any such use must be disclosed in the assessment, in line
with the subject's guidelines. Generative AI is not used to write full reports.
