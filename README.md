# HACMS — Healthcare Appointment and Capacity Management System

**ICT753 Industry Project (capstone) · King's Own Institute · Trimester 3 2026 (T326) · Project 03**

A web-based system that runs the appointment lifecycle for a multi-clinic healthcare provider and
turns the resulting records into consistent no-show and utilisation measures, with a what-if engine
for testing reminder and capacity policies before they are applied.

> **Synthetic data only.** This is a simulated operational system built for assessment. It holds no
> real patient data, integrates with no live clinical or practice-management system, and sends no
> real email or SMS. It offers no clinical recommendations and infers no individual health risk.

## This branch: the 70% milestone build

`milestone/70-percent` is a progress build for demonstration. It runs end to end on localhost with the core modules.
The modules not in it are marked *Planned* in the side menu, and each opens its design. **Build progress** in the
side menu shows this table inside the app.

| Module | In this build | Not in this build |
|---|---|---|
| Appointment booking | Patients, booking, reschedule, cancel, check-in; double bookings refused | |
| Availability and scheduling | Calendar, rosters, leave conflicts, services and clinic hours | |
| Attendance and outcomes | Outcomes, append-only status history, follow-up list, the provider's own sessions | |
| Operational dashboard | Today's queue, unused slots, capacity at risk, follow-ups | |
| Sign-in and shared screens | Sign-in by role, Access denied, empty, loading and error states | |
| Administration and audit | Accounts list, permission matrix, audit log | Adding and editing accounts, clinics and providers, policy settings |
| Reminder workflow | A simulated reminder is queued, moved or withdrawn with its booking | Queue screen, simulated sending and retries |
| Management analytics | | KPI screens, provider and lead-time breakdown, CSV export |
| Capacity planning | | What-if scenarios and saved runs |

That is 20 of the 28 designed screens (71%), 42 of 62 API operations (68%) and acceptance scenarios 1, 2, 3 and 6.
The reminder queue, analytics and capacity planning are work package WP7 in the proposal, scheduled for Weeks 9–10; the
admin editing screens are grouped with them. The database schema and the seed data are complete. Sections 1 to 12
describe the whole project, not only this build.

**Start it** with one line in Terminal on a Mac or Linux. It copies this branch into your home folder, starts it and
opens the browser. Nothing has to be installed first: without Node.js the launcher downloads its own copy, and without
PostgreSQL it runs the mock version (section 13).

```bash
curl -fsSL https://github.com/rakibii/ict753-hacms/archive/refs/heads/milestone/70-percent.tar.gz | tar xz -C ~ && bash ~/ict753-hacms-milestone-70-percent/scripts/start.sh
```

Next time, double-click **Start HACMS.command** in that folder. To work on the code, clone it instead:

```bash
git clone -b milestone/70-percent https://github.com/rakibii/ict753-hacms.git hacms-70
cd hacms-70
scripts/start.sh          # or: scripts/start.sh mock   (no database)
```

The site is at http://localhost:3000. Sign in as `dana.whitfield@example.test` with the password `hacms-demo`.

---

## 1. Background

The client is a multi-clinic healthcare provider whose scheduling information is spread across
manual records and disconnected reports. It cannot see missed appointments, waiting times or how
much of its available consultation capacity is actually used.

Appointment slots are perishable — once the time passes unused, that capacity is gone, but the
clinician's time has still been rostered and paid for. Because no single system records each
appointment from booking through to outcome, managers cannot measure no-shows reliably, cannot
compare clinics on the same basis, and cannot evaluate a reminder or overbooking policy before
committing to it.

## 2. Objective

Design, implement and evaluate a working information system that records appointments, manages
provider availability, surfaces no-show patterns, and supports evidence-based capacity planning.
The delivered solution must demonstrate both **operational transactions** and **decision-support**
functions. A dashboard without a functioning appointment workflow and a structured data store would
not meet the brief.

## 3. Users

| Role | Responsibilities in the system |
|---|---|
| Reception staff | Create, reschedule, cancel and check in appointments; work from the daily clinic schedule |
| Clinic manager | Configure services, clinic hours, appointment durations and planning assumptions; review KPIs and scenario comparisons |
| Healthcare provider | View assigned sessions and appointment status, without unnecessary patient detail |
| System administrator | Manage accounts, roles, audit logs and reference data |

## 4. Modules

| Module | Main users | What it provides |
|---|---|---|
| Appointment booking | Reception | Fictional patient reference, service type, clinic, provider, date and time; rejects double-bookings and invalid slots |
| Availability and scheduling | Clinic manager | Provider rosters, working hours, breaks, service durations and slot capacity; calendar and daily queue |
| Attendance and outcomes | Reception, provider | Attended, cancelled, late-cancelled and no-show outcomes with a timestamped status history |
| Reminder workflow | System | Simulated email and SMS queue with reminder status; no message reaches a real person |
| Operational dashboard | Reception, manager | Today's appointments, expected demand, unused slots, cancellations and outstanding follow-up actions |
| Management analytics | Clinic manager | No-show and utilisation metrics filtered by clinic, service, provider, weekday, booking lead time and period |
| Capacity planning | Clinic manager | Baseline schedule compared against changes to reminder coverage, appointment length, reserved slots and simulated overbooking |
| Administration and audit | Administrator | Roles, master data and policy settings, with significant booking and configuration changes logged |

## 5. Business rules

- A provider can never hold two overlapping appointments.
- Only authorised staff may modify schedules or view detailed booking records.
- Cancellations and no-shows are recorded as distinct outcomes, never merged.
- An appointment cannot be marked attended before its scheduled start without a documented override.
- Overbooking is available only as a clearly labelled simulation.
- The system makes no clinical recommendation and produces no individual health risk score.

## 6. Architecture and technology

Three-tier architecture. The stack keeps the team to Python and JavaScript and favours tools with
built-in validation, documentation and database-level constraints.

| Layer | Choice | Reason |
|---|---|---|
| Web interface | React (Next.js) with Chart.js | Responsive calendar, forms and embedded charts in one code base |
| Application services | Python FastAPI REST API | Request validation and automatic OpenAPI docs; shares Python with the analytics code |
| Database | PostgreSQL with Alembic migrations | Referential constraints, plus an exclusion constraint that blocks overlapping bookings even under concurrent attempts |
| Analytics | SQL views and Python (pandas) | Each KPI defined once for every dashboard; pandas generates seed data and independently re-checks KPI values |
| Delivery | GitHub, GitHub Actions, Docker Compose, Figma | Version control, automated tests, a reproducible demonstration environment, interface designs |

Three design rules apply throughout:

1. **Authorisation is enforced in the API**, not only in the interface.
2. **Booking and status changes are append-only** — history and audit tables, so any outcome can be traced.
3. **Every KPI has one documented definition**, shared by every dashboard that displays it.

## 7. Data design

A relational schema covering clinics, services, providers, rosters, appointment slots, fictional
patients, appointments, attendance events, reminder records, users and audit events — with primary
and foreign keys, validation constraints, indexing, a data dictionary and stated data-retention
assumptions.

Seed data is generated by a repeatable process with a fixed random seed, covering several clinics,
a range of service durations, all four attendance outcomes and seasonal demand patterns.

Current-state and proposed BPMN workflows are prepared for booking, cancellation, check-in and
management review, alongside use cases, a role-permission matrix, wireframes, an architecture
diagram and an API specification.

## 8. KPI definitions

Denominators and exclusions are stated explicitly so that two clinics can be compared on the same
basis.

| Measure | Definition |
|---|---|
| Eligible appointments | Attended + no-show + late-cancelled (cancellations made with notice are left out) |
| No-show rate | No-show appointments ÷ eligible appointments |
| Utilisation | Attended (occupied) appointment minutes ÷ available appointment minutes |
| Available minutes | Rostered minutes less breaks, the walk-in hold and leave, frozen per day once it has passed |
| Cancellation rate | (Cancelled + late-cancelled) ÷ all scheduled appointments with an outcome |
| Median booking lead time | Median whole days between booking and appointment, eligible appointments only |
| Average delay | Mean minutes from scheduled start to the time the patient was seen, where recorded |
| Unused capacity | Available minutes not occupied |
| Unserved demand | Booking requests with no slot offered within 14 days |

Each measure is defined once, in `database/migrations/005_kpi_views.sql`. This build shows the no-show rate, on the
dashboard (`backend/app/kpi.py`), and a test counts it again straight from the appointment table.

The scenario engine estimates the change in utilisation and unserved demand under user-selected
assumptions. Every scenario result is stored with its assumptions and labelled an **estimate**,
never a verified clinical improvement.

## 9. Non-functional requirements

- Authentication and role-based authorisation enforced server-side.
- Input validation, protected API endpoints, safe handling of concurrent booking attempts, audit events recorded.
- Responsive, accessible interfaces with understandable error and empty-state messages.
- Documented expected performance, tested against representative workloads including concurrent bookings and dashboard queries. Dashboard queries return within 2 seconds on a 12-month seeded dataset.
- Secrets held in environment variables; setup, backup and restore of the demonstration database documented.

## 10. Acceptance scenarios

These six scenarios are the acceptance tests for the Week 12 demonstration. Scenarios 1, 2, 3 and 6 work in this build.

1. A receptionist books an available slot, then attempts a duplicate booking — the second transaction is rejected without corrupting data.
2. A provider changes availability — conflicting future appointments are flagged for reassignment, never silently deleted.
3. A scheduled appointment becomes a no-show — the dashboard and status history update consistently.
4. A manager filters two clinics and compares no-show rate and slot utilisation using the same definitions.
5. A reminder-policy scenario changes assumptions and produces a traceable comparison against baseline capacity.
6. An unauthorised user attempts to edit another clinic's appointment, is denied, and the action is logged.

## 11. Delivery priorities

**Minimum viable product** — the appointment lifecycle, provider availability management, role-based
access, a persistent database, and a dashboard with validated no-show and utilisation measures.
Capacity what-if analysis is required in a basic reproducible form.

**Optional extensions** — predictive no-show modelling, waitlist optimisation and calendar
integration, attempted only once the core workflow and its evaluation are complete. Any prediction
must use a proper holdout evaluation and discuss bias, leakage and limitations.

**Out of scope** — real patient data or medical records, integration with live clinical systems,
real email or SMS, billing and Medicare claiming, clinical advice, overbooking of live appointments,
and native mobile apps.

## 12. Deliverables

- Working web application with documented installation steps, demonstration accounts and a seeded sample database
- Source repository, database schema and migrations, API documentation and architecture diagrams
- Requirements specification, stakeholder analysis, use cases, BPMN workflows and interface designs
- Operational and management dashboards with KPI definitions and scenario assumptions
- Test plan and results covering unit, integration, role-access, data validation, usability and performance checks
- Final technical report covering design decisions, limitations, business value and a deployment roadmap
- Live group demonstration and handover guide, with every member able to explain their contribution

## 13. Running it

**On a Mac or Linux**, one command starts PostgreSQL, the FastAPI service and the web interface. It uses Docker
Desktop if it is running, otherwise a local PostgreSQL 15+ (Postgres.app or Homebrew) with Python 3.11+. The web
interface runs on Node.js 20.9+; if there is none, the launcher downloads the official build from nodejs.org into
`.tools/`, checks it, and uses it only for this folder:

```bash
scripts/start.sh            # or: scripts/start.sh docker | native
```

On a Mac you can double-click **Start HACMS.command** instead. If PostgreSQL or Python is missing, the launcher offers
to install them with Homebrew; if you say no, or there is no Homebrew, it runs the mock version below.

The launcher creates `.env` with a random `API_SECRET_KEY`, applies the migrations, loads the synthetic data, starts
the API on http://localhost:8000 (documentation at `/docs`) and the web interface on http://localhost:3000, and opens
the browser. The sign-in page lists every demonstration account. Press Ctrl+C to stop.

**The web interface on its own**, on its built-in mock API, with no database and nothing to install. The screens, rules
and sample data are the same, kept in the browser:

```bash
scripts/start.sh mock
cd frontend && npm ci && npm run dev    # the same by hand, with Node.js 20.9+, on any platform including Windows
```

**With Docker Compose directly** (any platform, including Windows):

```bash
cp .env.example .env       # set API_SECRET_KEY, e.g. openssl rand -hex 32
docker compose up --build  # http://localhost:3000
```

**Evenings and weekends.** The clinics are closed then, so the launcher starts the demo clock at 09:12 on a weekday and
says so. Choose another time with `HACMS_DEMO_NOW=2026-12-17T09:12:00 scripts/start.sh`, or use the real time with
`HACMS_DEMO_NOW=off`.

**Tests**

```bash
cd backend && python -m pytest tests -q   # 106 tests; 62 of them need PostgreSQL (TEST_DATABASE_URL)
cd frontend && npm test                   # 20 business-rule tests for the mock API
```

GitHub Actions runs both suites on every push to this branch, the back end against a PostgreSQL 16 service.

The API's guide (settings, design, decisions, routes) is in [backend/README.md](backend/README.md); the front end's
(screens, demonstrating the acceptance scenarios, the mock API) is in [frontend/README.md](frontend/README.md).

## 14. Repository layout

```
backend/
  app/         FastAPI service: auth, RBAC, audit, booking rules, scheduling, attendance, seed data
  migrations/  Alembic environment that runs the SQL migrations in order
  tests/       rule tests and integration tests for acceptance scenarios 1, 2, 3 and 6
frontend/
  src/         Next.js web interface: 20 of the 28 screens, the mock API (src/lib/milestone.ts lists the build's scope)
  tests/       business-rule tests for the mock API (Vitest)
  prototype/   earlier operational dashboard prototype (opens from disk)
database/
  migrations/  versioned SQL schema: 001 initial, 002 KPI views, 003 status values, 004 workflow, 005 KPI views v2
  seed/        the original pandas seed generator and KPI cross-check
scripts/       start.sh: launcher for the whole system, Docker or native, or the mock-only front end
Start HACMS.command  opens scripts/start.sh with a double-click on a Mac
docker-compose.yml  PostgreSQL, API and web interface
docs/
  proposal/     Assessment 2 — project proposal
  design/       Assessment 3 — design and prototype, diagrams
  design/ui-ux/ UI/UX screens: 28 images with descriptions and build notes
  meetings/     weekly meeting minutes (template included)
  weekly-logs/  individual weekly activity logs
.github/     CI workflow and pull request template
```

## 15. Team

| Member | Lead role | Backup for |
|---|---|---|
| Ashikur Jaman Rakib (20034084) — team leader | Project manager; data and security lead | Front end |
| Khandaker Inzamamul Haque (20034584) | Back-end and quality lead | Data and security |
| Shariar Islam (20035043) | Business analyst and front-end lead | Back end |

Each member contributes an equal share and backs up another role, so no single person holds
critical knowledge.

## 16. How we work

- **Method** — hybrid. Assessment dates are fixed milestones; work between them runs in two-week Scrum-style sprints with a prioritised backlog, sprint planning, a supervisor review and a retrospective.
- **Board** — tasks live on the GitHub Projects board, each with an owner, a due date and a status.
- **Branches** — `main` stays releasable; work happens on `feature/<short-name>` branches.
- **Definition of done** — another member has reviewed the pull request, automated tests pass, documentation is updated.
- **Meetings** — one online team meeting each week plus the weekly tutorial. Minutes go in `docs/meetings/` within 24 hours, using the template in that folder.
- **Logs** — each member commits their own weekly activity log to `docs/weekly-logs/`.

## 17. Schedule

Twelve teaching weeks, 26 October 2026 to 29 January 2027. The 21 December – 3 January break is held
as a buffer, not planned as working time.

| Milestone | Due |
|---|---|
| Assessment 2 — Project proposal | Week 4, 16 November 2026 |
| Assessment 3 — Design and prototype | Week 8, 14 December 2026 |
| Assessment 4 — Project report | Week 11, 18 January 2027 |
| Assessment 5 — Presentation and demonstration | Week 12, 25 January 2027 |

## 18. Academic integrity

Coursework for ICT753 at King's Own Institute. Generative AI may be used for brainstorming, language
polishing and formatting, and any such use must be disclosed in the assessment, in line with the
subject's guidelines. Generative AI is not used to write full reports.
