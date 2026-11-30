# HACMS requirements specification

ICT753 Industry Project · Project 03 · T326
Prepared by Ashikur Jaman Rakib (team leader, data and security lead)

Requirements were gathered by document analysis of the Project 03 brief and a structured
walkthrough of each user role with the academic supervisor acting as client proxy. Functional
requirements are written as user stories; each one traces to a module in the brief, and the
acceptance scenarios in the brief serve as the acceptance tests.

---

## 1. Functional requirements

*What the system must do.*

| ID | User story | Acceptance test |
|---|---|---|
| FR-1 | As **reception**, I want to book an appointment against a clinic, service, provider, date and time so that the slot is reserved for a patient. | Booking appears in the daily queue |
| FR-2 | As **reception**, I want the system to reject a duplicate or overlapping booking so that a provider is never double-booked. | Scenario 1 — second transaction rejected, data not corrupted |
| FR-3 | As **reception**, I want to reschedule, cancel and check in an appointment so that the record matches what actually happened. | Status change written to history |
| FR-4 | As a **clinic manager**, I want to configure provider rosters, working hours, breaks, service durations and slot capacity so that bookable time reflects reality. | Calendar shows only bookable slots |
| FR-5 | As a **clinic manager**, I want conflicting future appointments flagged when availability changes so that no appointment is silently deleted. | Scenario 2 — conflicts listed for reassignment |
| FR-6 | As a **provider**, I want to mark an appointment attended, cancelled, late-cancelled or no-show so that outcomes are distinguishable. | Scenario 3 — dashboard and history update together |
| FR-7 | As the **system**, I want to queue simulated email and SMS reminders and track their state so that reminder coverage can be measured. | Reminder state visible; nothing is delivered |
| FR-8 | As **reception**, I want a dashboard of today's appointments, expected demand, unused slots and cancellations so that I can work from one daily view. | Figures match the underlying records |
| FR-9 | As a **clinic manager**, I want to filter no-show and utilisation metrics by clinic, service, provider, weekday, booking lead time and period so that I can compare like with like. | Scenario 4 — two clinics compared on identical definitions |
| FR-10 | As a **clinic manager**, I want to run what-if scenarios on reminder coverage, appointment length, reserved slots and overbooking so that I can test a policy before applying it. | Scenario 5 — result stored with its assumptions and labelled an estimate |
| FR-11 | As an **administrator**, I want to manage accounts, roles and master data so that each user sees only what their role allows. | Scenario 6 — cross-clinic edit denied |
| FR-12 | As an **administrator**, I want significant booking and configuration changes logged so that any outcome can be traced. | Audit entry written with actor, action and outcome |

## 2. Non-functional requirements

*How well the system must do it.*

| ID | Category | Requirement | How it is verified |
|---|---|---|---|
| NFR-1 | Security | Authentication and role-based authorisation enforced server-side, not only in the interface | Role-access tests call the API directly, bypassing the UI |
| NFR-2 | Performance | Dashboard queries return within 2 seconds on the 12-month seeded dataset | Timed queries against ~30,000 appointments |
| NFR-3 | Concurrency | Two simultaneous bookings for the same provider and time cannot both succeed | Parallel-insert test against the database constraint |
| NFR-4 | Data integrity | Status changes are append-only; a prior status is never overwritten without a trace | History row count increases on every change |
| NFR-5 | Usability | Responsive interfaces with understandable error and empty-state messages | Usability walkthrough per role |
| NFR-6 | Accessibility | WCAG 2.2 level AA for colour contrast, keyboard navigation and form labelling | Automated accessibility scan plus manual keyboard pass |
| NFR-7 | Privacy | Synthetic patient references only; no real or de-identified clinical data, no live integrations, no real messages sent | Code and schema review |
| NFR-8 | Auditability | Every permission denial and configuration change is recorded with actor, action, entity and outcome | Audit table inspected after the role-access tests |
| NFR-9 | Maintainability | Versioned migrations, automated tests, Docker Compose setup, secrets in environment variables | Clean checkout builds and runs from the README |
| NFR-10 | Scalability | A new clinic is added by configuration, not code; every operational table carries a clinic identifier | Seed a fourth clinic without schema changes |

## 3. Out of scope

Real patient data or medical records; integration with live clinical or practice-management
systems; real email or SMS delivery; billing and Medicare claiming; clinical advice or individual
risk scoring; overbooking of live appointments; native mobile applications.
