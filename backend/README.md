# HACMS API (FastAPI and PostgreSQL)

The application tier of HACMS: every route the 28 screens use, the booking and attendance rules, role-based
access, the audit log, the KPI definitions and the capacity-planning model, on a PostgreSQL database.

> **Synthetic data only.** Every patient reference, name and number is generated. Reminders are simulated and
> never reach a real person. Nothing integrates with a live clinical system.

## Run it

The quickest way is the launcher or Docker Compose in the repository root (see the root README). To run the API
on its own you need Python 3.11 or later and PostgreSQL 15 or later.

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example ../.env          # then set API_SECRET_KEY, e.g. openssl rand -hex 32
python -m app.cli setup             # runs the migrations, then loads synthetic data if there is none
uvicorn app.main:app --reload       # http://localhost:8000, interactive documentation at /docs
```

| Command | What it does |
|---|---|
| `python -m app.cli migrate` | Applies `database/migrations/001` to `005` through Alembic (`alembic upgrade head` does the same) |
| `python -m app.cli seed` | Replaces all data with a fresh synthetic dataset built around today (about 5 seconds) |
| `python -m app.cli seed --if-stale` | Seeds only when there is no data, or when it was generated on another day |
| `python -m app.cli setup` | Migrate, then seed if empty: what the launchers run |
| `python -m pytest tests -q` | 120 tests: 51 rule tests with no database, 69 integration tests against PostgreSQL |

Integration tests use `TEST_DATABASE_URL` (default `postgresql://hacms:hacms@localhost:5432/hacms_test`); the
database's name must contain `test`, because its schema is rebuilt. Without PostgreSQL they are skipped.

### Settings

All settings come from environment variables; a `.env` file in the repository root is read too.

| Variable | Default | Meaning |
|---|---|---|
| `API_SECRET_KEY` | required | Keys the session-token digests. The API refuses to start without it |
| `DATABASE_URL` | `postgresql://hacms:hacms@localhost:5432/hacms` | PostgreSQL connection |
| `HACMS_DEMO_TOOLS` | `true` | Demo accounts on the sign-in page, the Demo tools menu and the `/demo` routes |
| `HACMS_RESEED_IF_STALE` | `false` (`true` in Docker and the launcher) | Regenerate the data when the API starts on a new day |
| `HACMS_SEED_ON_START`, `HACMS_MIGRATE_ON_START` | `false` | Seed when empty, or migrate, when the API starts |
| `HACMS_DEMO_NOW` | unset | Pins the clock, e.g. `2026-12-08T09:12:00`; the web interface takes its time from `/health` |
| `HACMS_TIMEZONE` | `Australia/Sydney` | Time zone for administrators and new clinics (each clinic has its own) |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Where the web interface runs |
| `HACMS_REMINDER_TICK_SECONDS` | `60` | How often the simulated reminder dispatcher runs; `0` turns it off |

## How it is built

```
app/
  main.py          FastAPI app: CORS, error bodies, Server-Timing header, routers, the reminder dispatcher
  context.py       sign-in check per request, one transaction per request, audit and permission helpers
  rbac.py          the permission matrix and the role and clinic-scope decision
  scheduling.py    rosters, breaks, the walk-in hold, leave, free time, slots and the no-overlap check
  kpi.py           KPI definitions and the analytics breakdowns
  scenario.py      the what-if model for capacity planning
  capacity.py      freezes each past day's available minutes (the utilisation denominator)
  reminders.py     queue, withdraw and the simulated dispatcher with retries
  views.py         an appointment as the screens show it, and its status history
  schemas.py       request and response shapes, field for field as frontend/src/lib/types.ts
  routers/         auth, desk (booking lifecycle), people (patients, follow-ups, reminders), schedule,
                   manage (services, rosters, leave), analytics (KPIs, scenarios), admin, demo
  seed/            the synthetic dataset: reference data, a seeded random stream, generator, loader
  cli.py           migrate and seed
migrations/        Alembic, running the SQL files in ../database/migrations/ in order
tests/             test_rules.py (no database), test_acceptance.py, test_auth_admin.py
```

**One transaction per request.** A handler commits only when it finishes, so a rejected request writes nothing.
Audit entries for refused or rejected requests are written again in their own transaction after the rollback,
so every attempt stays traceable (NFR-8).

**Double booking (scenario 1, NFR-3).** The API checks for an overlap first, to answer 409 with the clashing
times, but the guarantee is the database's exclusion constraint `appointment_no_double_booking`: when two
requests pass the check at the same moment, PostgreSQL lets one insert through and the other fails, which is
also answered 409. A test runs two bookings in parallel threads to show it.

**Sessions.** `POST /auth/login` returns a random 256-bit token. Only an HMAC-SHA-256 digest of it is stored, so a
copy of the database cannot be used to sign in. Sessions end after the policy's idle time (30 minutes), on sign-out,
or when the account is disabled. After five failed attempts the account locks until an administrator resets it.

**One-time passwords.** A new account, or one an administrator resets, starts on a password that is shown once. Until its
owner replaces it with `POST /auth/password`, every other route answers 403. A change ends the person's other sessions,
and a wrong current password counts as a failed sign-in.

**History is append-only.** Triggers refuse UPDATE and DELETE on `attendance_event`, `audit_event` and
`scenario_run` (NFR-4).

**KPIs are defined once.** `kpi.py` and the SQL views in `005_kpi_views.sql` use the same definitions (also shown on
the Policy settings screen), and a test checks that the API and `v_clinic_month_kpi` agree month by month. Available
minutes are frozen per day in `provider_capacity_day`, before any roster or clinic-hours change, so a change applies
from today and never rewrites past utilisation.

**The same data as the mock API.** The seed reproduces the web interface's mock generator draw for draw, from the
fixed seed 20261026. For the same day and time, the real API and the mock answer the same requests with the same
appointments and figures, which is how the API was checked against the screens.

### Decisions taken (screen inventory, "Decisions to confirm")

1. **Eligible appointments** for the no-show rate: attended, no-show and late-cancelled; cancellations made with
   notice are left out.
2. **Average delay** is measured from the scheduled start to the time the patient was seen, where it was recorded.
3. **Unserved demand** comes from `booking_request` rows: requests that found no slot within 14 days.
4. **Default policy**: 24-hour late-cancellation notice, reminders 48 hours ahead, 12-week booking window, sign-out
   after 30 idle minutes, lock after 5 failed sign-ins. All are editable on the Policy settings screen and audited.

### Performance (NFR-2)

On the seeded 12-month dataset (about 39,000 appointments), measured locally: the 12-month KPIs for all three
clinics take about 0.3 s the first time and 5 ms from the cache; the dashboard, slots, calendar, attendance and audit
log take 5 to 25 ms. Every response carries a `Server-Timing` header.

## Routes

The full contract, with request and response shapes, is at `/docs` while the API runs.

| Area | Routes |
|---|---|
| Sign-in | `POST /auth/login`, `POST /auth/logout`, `POST /auth/password`, `GET /me`, `GET /auth/demo-accounts` |
| Reception | `GET /dashboard/today`, `GET /slots`, `POST /appointments`, `GET /appointments/{id}`, `GET /appointments/{id}/history`, `POST /appointments/{id}/reschedule`, `/cancel`, `/check-in`, `/outcome` |
| Patients and follow-ups | `GET, POST /patients`, `GET /patients/{id}`, `GET /follow-ups`, `POST /follow-ups/{id}/close`, `GET /attendance` |
| Reminders | `GET /reminders`, `POST /reminders/requeue` |
| Schedule | `GET /calendar`, `GET /me/sessions`, `GET /services`, `GET /providers`, `GET /clinics`, `GET /settings` |
| Manager | `PATCH /services/{id}`, `POST /services`, `PATCH /clinics/{id}/hours`, `GET, PUT /providers/{id}/roster`, `POST /providers/{id}/leave`, `GET /leave/{id}/conflicts`, `POST /leave/{id}/apply` |
| Analytics | `GET /kpis` and `GET /kpis/export.csv` (by clinic, service, provider, weekday, lead time and period), `GET /kpis/breakdown`, `GET /scenarios/baseline`, `GET, POST /scenarios`, `GET /scenarios/{id}`, `GET /scenarios/{id}/export.csv` |
| Administration | `GET, POST /users`, `GET, PATCH /users/{id}`, `POST /users/{id}/reset-password`, `/disable`, `/enable`, `GET /roles/permissions`, `POST /clinics`, `POST /providers`, `PATCH /settings`, `GET /settings/changes`, `GET /audit`, `GET /audit/export.csv` |
| Demo tools | `GET /demo/state`, `POST /demo/race`, `GET /demo/other-clinic-appointment`, `POST /demo/reset` |
| Meta | `GET /health` |

Errors are `{"detail": "..."}`, with `field` when one form field should be marked, and the status codes the screens
expect: 401 (not signed in or session ended), 403 (role or clinic; the body names nothing about the record),
404, 409 (a clash, nothing written) and 422 (a rule or a field).
