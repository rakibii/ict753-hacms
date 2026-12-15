# HACMS front end (Next.js)

The web interface for HACMS, built with React (Next.js 16) and TypeScript from the UI/UX canvas
([docs/design/ui-ux](../docs/design/ui-ux/README.md)), as set out in the Assessment 2 proposal.

> **70% milestone build.** 20 of the 28 screens are here. The other eight are marked *Planned* in the side menu where
> they have an item, and open a page with their design. `src/lib/milestone.ts` holds the scope; the **Build progress**
> page (`/progress`) shows it. Chart.js arrives with the analytics screens.

It runs in two modes. **Live** (`NEXT_PUBLIC_API_MODE=live`) sends every request to the FastAPI service in
[backend/](../backend/README.md), on PostgreSQL. **Mock** (the default when you run this folder on its own) answers
the same routes, with the same status codes (201, 401, 403, 404, 409, 422), from an API that lives in the browser,
so the interface can be shown with nothing but Node.js installed. Both modes generate the same synthetic data from
the same seed, so for the same day they show the same appointments and figures.

To run the whole system, use `scripts/start.sh` or `docker compose up` in the repository root.

> **Synthetic data only.** Every patient reference, name and number is generated. Nothing is sent anywhere.

## Run it

Requires Node.js 20.9 or later (22 LTS recommended).

```bash
cd frontend
npm ci            # installs exactly what package-lock.json lists
npm run dev       # http://localhost:3000
```

Sign in with a demonstration account. Every one uses the password `hacms-demo`; the sign-in page also lists
them under **Demonstration accounts**.

| Account | Role | Clinic |
|---|---|---|
| `dana.whitfield@example.test` | Reception | Woy Woy |
| `m.lenihan@example.test` | Clinic manager | Woy Woy |
| `a.serrano@example.test` | Provider (Provider 01) | Woy Woy |
| `t.ferreira@example.test` | Reception | Gosford |
| `p.nandakumar@example.test` | Administrator | All clinics |

Other scripts:

| Command | What it does |
|---|---|
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | TypeScript, strict mode |
| `npm test` | Business-rule tests for the mock API (Vitest), run by CI |

### Settings

Copy `.env.example` to `.env.local` to change them.

| Variable | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_API_MODE` | `mock` | `mock` uses the in-browser API; `live` sends every request to the FastAPI service |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8000` | FastAPI base URL in live mode |
| `NEXT_PUBLIC_DEMO_NOW` | unset | Pins the demo clock, e.g. `2026-12-08T09:12:00`, so a recorded demo always lands on a clinic day |

## Screens and routes

| # | Screen | Route | Roles | This build |
|---|---|---|---|---|
| 01 | Sign in | `/login` | All | Yes |
| 02 | Operational dashboard | `/dashboard` | Reception, manager | Yes |
| 03–04 | New booking, Booking rejected (409) | `/bookings/new` | Reception, manager | Yes |
| 05 | Booking confirmed (201) | `/appointments/{id}/confirmed` | Reception, manager | Yes |
| 06 | Patients | `/patients` | Reception, manager | Yes |
| 07 | Appointment details | `/appointments/{id}` | All (provider: own) | Yes |
| 08 | Reschedule | `/appointments/{id}/reschedule` | Reception, manager | Yes |
| 09 | Cancel appointment | `/appointments/{id}/cancel` | Reception, manager | Yes |
| 10 | Follow-up list | `/follow-ups` | Reception, manager | Yes |
| 11 | Attendance and outcomes | `/appointments/{id}/outcome` (list at `/attendance`) | Reception, manager, provider | Yes |
| 12 | Reminder queue | `/reminders` | Reception, manager, administrator | Planned |
| 13 | Calendar | `/calendar` | All (provider: own) | Yes |
| 14 | Provider availability | `/rosters/{providerId}` | Manager | Yes |
| 15 | Resolve leave conflicts | `/rosters/leave/{leaveId}` | Manager | Yes |
| 16 | Services and slot capacity | `/services` | Manager | Yes |
| 17 | Management analytics | `/analytics` | Manager, administrator | Planned |
| 18 | Provider and lead-time breakdown | `/analytics/breakdown` | Manager, administrator | Planned |
| 19 | Capacity planning | `/capacity` | Manager, administrator | Planned |
| 20 | Saved scenarios | `/capacity/scenarios` | Manager, administrator | Planned |
| 21 | Provider: my sessions | `/my-sessions` | Provider | Yes |
| 22 | Users and roles | `/admin/users` | Administrator | Yes |
| 23 | Add or edit user | `/admin/users/new`, `/admin/users/{id}` | Administrator | Planned |
| 24 | Clinics and providers | `/admin/clinics` | Administrator | Planned |
| 25 | Policy settings | `/admin/settings` | Administrator | Planned |
| 26 | Audit log | `/admin/audit` | Administrator | Yes |
| 27 | Access denied (403) | `/403` | All | Yes |
| 28 | Empty, loading and error states | `/states` (shared components) | All | Yes |

The side menu is filtered by role (screen inventory, decision 4). Hiding an item is convenience only: every
request is checked by the API, and a refused request opens Access denied and is written to the audit log.

## Demonstrating the acceptance scenarios

Scenarios 1, 2, 3 and 6 work in this build.

1. **Booking and double-booking.** As Dana, open *New booking* in two browser tabs (tick *Keep me signed in* so
   both tabs share the session). Pick the same free slot in both, confirm in the first tab (201, *Booking
   confirmed*), then confirm in the second: the second tab shows *Booking rejected* (409), nothing is saved and
   the slot list refreshes. In one window, *Demo tools → Next booking loses a race* does the same.
2. **Leave over booked appointments.** As Marcus, open *Rosters*, add leave over a working afternoon and press
   *Check for conflicts*. The warning links to *Resolve leave conflicts*; the leave stays pending until every
   appointment has a decision, then reassignments and follow-ups are written together.
3. **No-show.** As Dana, open *Attendance*, record a no-show. The status history, the dashboard tiles and the
   follow-up list update from the same record (open the dashboard in another tab to watch it change).
4. **Two clinics compared.** Planned, with *Analytics*.
5. **Reminder policy scenario.** Planned, with *Capacity planning*.
6. **Unauthorised edit.** As Dana, *Demo tools → Try to cancel another clinic's appointment*. The API refuses
   (403), *Access denied* names no record detail, and as Priya the *Audit log* (filter *Denied only*) shows the
   attempt.

*Demo tools → Reset demo data* restores the seeded state at any time.

## How the mock API works

- `src/lib/mock/server.ts` routes requests to handlers in `handlers-desk.ts` (reception and provider),
  `handlers-manage.ts` (manager) and `handlers-admin.ts` (administrator).
- **Transactions.** Every write runs on a copy of the data and is committed only if the handler finishes, so a
  rejected request writes nothing. Audit entries for refused requests are kept either way.
- **Shared state.** The data lives in `localStorage`, so every tab sees the same appointments. That is what makes
  the two-tab 409 genuine rather than simulated.
- **Exclusion constraint.** `findOverlap` in `domain.ts` mirrors `appointment_no_double_booking` in
  `database/migrations/001_initial_schema.sql`: booked, arrived and attended appointments block a provider's time.
- **RBAC.** `rbac.ts` mirrors `backend/app/rbac.py`, including the three permissions the Users and roles design
  added (`service:manage`, `masterdata:manage`, `settings:manage`).
- **Synthetic data.** `seed.ts` builds two weeks back and six weeks ahead around today for 13 providers at three
  clinics; `history.ts` builds 12 months of history. Both use the fixed seed `20261026` from
  `database/seed/generate_seed.py`, so everyone sees the same data on the same day. The data resets each day.
- **KPIs.** `kpi.ts` works out the dashboard's 12-month no-show rate, on the definition in `005_kpi_views.sql`.
- **Storage.** The keys start with `hacms-m70`, so this build never reads data that another HACMS build left in the
  same browser.

`tests/mock-api.test.ts` checks the business rules against the acceptance scenarios; `backend/tests` checks the
FastAPI service against the same scenarios.

## Live mode: the real API

`scripts/start.sh` in the repository root starts the API and this interface in live mode. To do it by hand, run the
API (see [backend/README.md](../backend/README.md)), then:

```bash
NEXT_PUBLIC_API_MODE=live NEXT_PUBLIC_API_BASE_URL=http://localhost:8000 npm run dev
```

In live mode the client (`src/lib/api/client.ts`) sends a bearer token, turns 401 into *Sign in* and 403 into
*Access denied*, and takes the time from the API's `/health`, so "today" is the day the server's rules use. Screens
that follow live data refresh when another tab in the browser changes something, when they come back into view, and
every 20 seconds. The demonstration accounts and the *Demo tools* menu come from the API while its demo tools are on
(`HACMS_DEMO_TOOLS`).

The open points this README listed before the API existed are settled in the API:

| Topic | Settled as |
|---|---|
| Sign-in | `POST /auth/login` with email and password returns `{ token, user }`; server-side sessions with an idle limit |
| Appointment status | `arrived` (checked in) added by migration 003; it holds the provider's time like booked and attended |
| Reminder status | `queued`, `sent`, `failed`, `skipped`, `withdrawn`, with a simulated dispatcher and retries |
| Permissions | `service:manage`, `masterdata:manage`, `settings:manage` added to `backend/app/rbac.py` |
| Cancellation rate | (cancelled + late-cancelled) ÷ all scheduled, in the API and in the SQL views |
| Error bodies | `{ "detail": "..." }`, with `field` for the form field to mark |

## Accessibility

Labels on every field, errors under the field and announced with `role="alert"`, visible focus rings, status
pills that always carry a word as well as a colour, and a menu that collapses on a phone. Run an automated scan (for example axe) and a keyboard pass as part of the
usability tests (NFR-6).

## Layout

```
src/
  app/                 routes (App Router); (app)/ holds the signed-in screens
  components/          shell, UI building blocks, the booking form, the page for planned modules
  lib/
    api/client.ts      requests, tokens, 401/403 handling, CSV download
    milestone.ts       what the 70% milestone build contains, and what comes next
    mock/              the in-browser API: handlers, rules, seed data
    types.ts           domain and API types
    format.ts, time.ts display formats and the demo clock
tests/                 Vitest business-rule tests
prototype/             the earlier single-file dashboard prototype
```
