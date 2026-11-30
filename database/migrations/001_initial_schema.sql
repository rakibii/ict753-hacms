-- HACMS initial schema
-- ICT753 Industry Project (Project 03) — synthetic data only, no real patient records.
-- Target: PostgreSQL 15+

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- needed by the no-overlap constraint below

-- ---------------------------------------------------------------- reference data

CREATE TABLE clinic (
    clinic_id     SERIAL PRIMARY KEY,
    name          TEXT        NOT NULL UNIQUE,
    timezone      TEXT        NOT NULL DEFAULT 'Australia/Sydney',
    opens_at      TIME        NOT NULL,
    closes_at     TIME        NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT clinic_hours_ordered CHECK (closes_at > opens_at)
);

CREATE TABLE service (
    service_id        SERIAL PRIMARY KEY,
    clinic_id         INT  NOT NULL REFERENCES clinic(clinic_id) ON DELETE RESTRICT,
    name              TEXT NOT NULL,
    duration_minutes  INT  NOT NULL,
    CONSTRAINT service_duration_positive CHECK (duration_minutes BETWEEN 5 AND 240),
    UNIQUE (clinic_id, name)
);

CREATE TABLE provider (
    provider_id   SERIAL PRIMARY KEY,
    clinic_id     INT  NOT NULL REFERENCES clinic(clinic_id) ON DELETE RESTRICT,
    full_name     TEXT NOT NULL,
    discipline    TEXT NOT NULL,
    active        BOOLEAN NOT NULL DEFAULT TRUE
);

-- Fictional patient references only. No clinical data is stored anywhere in this schema.
CREATE TABLE patient_ref (
    patient_ref_id SERIAL PRIMARY KEY,
    display_code   TEXT NOT NULL UNIQUE,     -- e.g. 'PT-00142'
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- access control

CREATE TYPE user_role AS ENUM ('reception', 'clinic_manager', 'provider', 'administrator');

CREATE TABLE app_user (
    user_id       SERIAL PRIMARY KEY,
    clinic_id     INT       REFERENCES clinic(clinic_id) ON DELETE RESTRICT,
    email         TEXT      NOT NULL UNIQUE,
    password_hash TEXT      NOT NULL,
    role          user_role NOT NULL,
    provider_id   INT       REFERENCES provider(provider_id),
    active        BOOLEAN   NOT NULL DEFAULT TRUE,
    -- an administrator is global; every other role is scoped to one clinic
    CONSTRAINT user_clinic_scope CHECK (role = 'administrator' OR clinic_id IS NOT NULL),
    CONSTRAINT user_provider_link CHECK (role <> 'provider' OR provider_id IS NOT NULL)
);

-- ---------------------------------------------------------------- scheduling

CREATE TABLE roster_session (
    session_id   SERIAL PRIMARY KEY,
    provider_id  INT       NOT NULL REFERENCES provider(provider_id) ON DELETE CASCADE,
    starts_at    TIMESTAMPTZ NOT NULL,
    ends_at      TIMESTAMPTZ NOT NULL,
    session_type TEXT      NOT NULL DEFAULT 'clinic',   -- clinic | break | leave
    CONSTRAINT roster_time_ordered CHECK (ends_at > starts_at),
    -- a provider cannot be rostered to two overlapping sessions
    CONSTRAINT roster_no_overlap EXCLUDE USING gist (
        provider_id WITH =,
        tstzrange(starts_at, ends_at) WITH &&
    )
);

CREATE TYPE appointment_status AS ENUM
    ('booked', 'attended', 'cancelled', 'late_cancelled', 'no_show');

CREATE TABLE appointment (
    appointment_id  SERIAL PRIMARY KEY,
    clinic_id       INT NOT NULL REFERENCES clinic(clinic_id)      ON DELETE RESTRICT,
    service_id      INT NOT NULL REFERENCES service(service_id)    ON DELETE RESTRICT,
    provider_id     INT NOT NULL REFERENCES provider(provider_id)  ON DELETE RESTRICT,
    patient_ref_id  INT NOT NULL REFERENCES patient_ref(patient_ref_id),
    starts_at       TIMESTAMPTZ NOT NULL,
    ends_at         TIMESTAMPTZ NOT NULL,
    booked_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    status          appointment_status NOT NULL DEFAULT 'booked',
    reminder_sent   BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT appointment_time_ordered CHECK (ends_at > starts_at),
    CONSTRAINT appointment_booked_before_start CHECK (booked_at <= starts_at),
    -- Acceptance scenario 1: a provider can never hold two overlapping appointments.
    -- Enforced in the database, so concurrent transactions cannot both succeed.
    CONSTRAINT appointment_no_double_booking EXCLUDE USING gist (
        provider_id WITH =,
        tstzrange(starts_at, ends_at) WITH &&
    ) WHERE (status IN ('booked', 'attended'))
);

CREATE INDEX appointment_clinic_start_idx   ON appointment (clinic_id, starts_at);
CREATE INDEX appointment_provider_start_idx ON appointment (provider_id, starts_at);
CREATE INDEX appointment_status_idx         ON appointment (status);

-- Append-only history: a status is never overwritten without leaving a trace.
CREATE TABLE attendance_event (
    event_id        BIGSERIAL PRIMARY KEY,
    appointment_id  INT NOT NULL REFERENCES appointment(appointment_id) ON DELETE CASCADE,
    old_status      appointment_status,
    new_status      appointment_status NOT NULL,
    changed_by      INT REFERENCES app_user(user_id),
    changed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    note            TEXT
);

CREATE INDEX attendance_event_appointment_idx ON attendance_event (appointment_id, changed_at);

-- Simulated only. Nothing in this table is ever delivered to a real person.
CREATE TABLE reminder (
    reminder_id     BIGSERIAL PRIMARY KEY,
    appointment_id  INT  NOT NULL REFERENCES appointment(appointment_id) ON DELETE CASCADE,
    channel         TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
    queued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    simulated_state TEXT NOT NULL DEFAULT 'queued'
                    CHECK (simulated_state IN ('queued', 'sent', 'failed'))
);

-- ---------------------------------------------------------------- audit

CREATE TABLE audit_event (
    audit_id     BIGSERIAL PRIMARY KEY,
    user_id      INT REFERENCES app_user(user_id),
    action       TEXT NOT NULL,
    entity       TEXT NOT NULL,
    entity_id    TEXT,
    outcome      TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied')),
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    detail       JSONB
);

CREATE INDEX audit_event_time_idx ON audit_event (occurred_at DESC);

COMMIT;
