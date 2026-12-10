-- HACMS migration 004: the workflow tables the 28 screens need.
-- ICT753 Industry Project (Project 03). Synthetic data only, no real patient records.
--
-- Implements the data-model additions listed in docs/design/ui-ux/screen-inventory.md:
-- clinic open days and the walk-in hold, service lengths that apply from a date, the
-- providers who offer each service, weekly roster patterns, leave, check-in, a full
-- appointment history, reminder states, follow-ups, policy settings, saved scenario
-- runs, unserved demand, sign-in rules and sessions, and the clinic on each audit entry.

BEGIN;

-- The KPI views of 002 depend on columns changed below; 005 rebuilds them.
DROP VIEW IF EXISTS v_booking_profile;
DROP VIEW IF EXISTS v_utilisation;
DROP VIEW IF EXISTS v_no_show_rate;
DROP VIEW IF EXISTS v_eligible_appointment;

-- Append-only tables refuse UPDATE and DELETE (NFR-4, NFR-8).
CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END
$$;

-- ---------------------------------------------------------------- clinics

ALTER TABLE clinic
    ADD COLUMN short_name     TEXT,
    ADD COLUMN open_days      SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}',
    ADD COLUMN walk_in_slots  SMALLINT   NOT NULL DEFAULT 0,
    ADD COLUMN walk_in_start  TIME       NOT NULL DEFAULT '12:00',
    ADD COLUMN walk_in_end    TIME       NOT NULL DEFAULT '13:00';

UPDATE clinic SET short_name = name WHERE short_name IS NULL;

ALTER TABLE clinic
    ALTER COLUMN short_name SET NOT NULL,
    ADD CONSTRAINT clinic_open_days_valid
        CHECK (cardinality(open_days) > 0 AND open_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
    ADD CONSTRAINT clinic_walk_in_range CHECK (walk_in_slots BETWEEN 0 AND 20),
    -- slots held for walk-ins sit inside opening hours
    ADD CONSTRAINT clinic_walk_in_inside_hours CHECK (
        walk_in_slots = 0
        OR (walk_in_end > walk_in_start AND walk_in_start >= opens_at AND walk_in_end <= closes_at));

-- ---------------------------------------------------------------- providers and services

COMMENT ON COLUMN provider.full_name IS
    'Display name. The synthetic data uses provider codes (Provider 01) rather than personal names.';

-- Composite keys, so the tables below can require a provider and a service to share a clinic.
ALTER TABLE provider ADD CONSTRAINT provider_id_clinic_key UNIQUE (provider_id, clinic_id);
ALTER TABLE service  ADD CONSTRAINT service_id_clinic_key  UNIQUE (service_id, clinic_id);

ALTER TABLE service
    ADD COLUMN short_name TEXT,
    ADD COLUMN active     BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE service SET short_name = name WHERE short_name IS NULL;
ALTER TABLE service ALTER COLUMN short_name SET NOT NULL;

-- A change of length applies to bookings from a date onwards; existing bookings keep theirs.
CREATE TABLE service_duration (
    service_id      INT  NOT NULL REFERENCES service(service_id) ON DELETE CASCADE,
    effective_from  DATE NOT NULL,
    minutes         INT  NOT NULL,
    PRIMARY KEY (service_id, effective_from),
    CONSTRAINT service_duration_range CHECK (minutes BETWEEN 5 AND 240 AND minutes % 5 = 0)
);

INSERT INTO service_duration (service_id, effective_from, minutes)
SELECT service_id, DATE '2026-01-01', duration_minutes FROM service;

ALTER TABLE service DROP COLUMN duration_minutes;

-- Which providers offer each service (screens 15 and 16). Both must belong to the same clinic.
CREATE TABLE provider_service (
    clinic_id    INT NOT NULL,
    provider_id  INT NOT NULL,
    service_id   INT NOT NULL,
    PRIMARY KEY (provider_id, service_id),
    FOREIGN KEY (provider_id, clinic_id) REFERENCES provider (provider_id, clinic_id) ON DELETE CASCADE,
    FOREIGN KEY (service_id, clinic_id)  REFERENCES service (service_id, clinic_id)   ON DELETE CASCADE
);
CREATE INDEX provider_service_service_idx ON provider_service (service_id);

-- ---------------------------------------------------------------- rosters and leave

-- The weekly pattern. Bookable time for a day is derived from the pattern, the clinic's
-- open days, breaks, the walk-in hold and leave.
CREATE TABLE roster_pattern (
    provider_id   INT      NOT NULL REFERENCES provider(provider_id) ON DELETE CASCADE,
    weekday       SMALLINT NOT NULL,
    starts        TIME     NOT NULL,
    ends          TIME     NOT NULL,
    break_starts  TIME,
    break_ends    TIME,
    PRIMARY KEY (provider_id, weekday),
    CONSTRAINT roster_pattern_weekday CHECK (weekday BETWEEN 1 AND 7),
    CONSTRAINT roster_pattern_ordered CHECK (ends > starts),
    CONSTRAINT roster_pattern_break CHECK (
        (break_starts IS NULL AND break_ends IS NULL)
        OR (break_starts IS NOT NULL AND break_ends IS NOT NULL
            AND break_ends > break_starts AND break_starts >= starts AND break_ends <= ends))
);

CREATE TYPE leave_status AS ENUM ('pending', 'applied');

-- Leave stays pending until every booked appointment inside it has a decision
-- (acceptance scenario 2). Nothing is deleted.
CREATE TABLE provider_leave (
    leave_id     SERIAL PRIMARY KEY,
    provider_id  INT          NOT NULL REFERENCES provider(provider_id) ON DELETE CASCADE,
    starts_at    TIMESTAMPTZ  NOT NULL,
    ends_at      TIMESTAMPTZ  NOT NULL,
    status       leave_status NOT NULL DEFAULT 'pending',
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    created_by   INT          REFERENCES app_user(user_id),
    applied_at   TIMESTAMPTZ,
    CONSTRAINT provider_leave_ordered CHECK (ends_at > starts_at),
    CONSTRAINT provider_leave_applied CHECK ((status = 'applied') = (applied_at IS NOT NULL)),
    CONSTRAINT provider_leave_no_overlap EXCLUDE USING gist (
        provider_id WITH =,
        tstzrange(starts_at, ends_at) WITH &&
    )
);

-- Available minutes per provider per past day. A day is frozen once it has passed, so a later
-- change to a roster or to clinic hours never rewrites the utilisation denominator.
CREATE TABLE provider_capacity_day (
    provider_id        INT  NOT NULL REFERENCES provider(provider_id) ON DELETE CASCADE,
    day                DATE NOT NULL,
    clinic_id          INT  NOT NULL REFERENCES clinic(clinic_id),
    available_minutes  INT  NOT NULL,
    PRIMARY KEY (provider_id, day),
    CONSTRAINT provider_capacity_day_nonnegative CHECK (available_minutes >= 0)
);
CREATE INDEX provider_capacity_day_clinic_idx ON provider_capacity_day (clinic_id, day);

-- The concrete sessions of 001 are replaced by the pattern, leave and the capacity snapshot.
DROP TABLE roster_session;

-- ---------------------------------------------------------------- accounts and sessions

ALTER TABLE app_user
    ADD COLUMN full_name             TEXT,
    ADD COLUMN must_change_password  BOOLEAN     NOT NULL DEFAULT FALSE,
    ADD COLUMN failed_sign_ins       SMALLINT    NOT NULL DEFAULT 0,
    ADD COLUMN locked_until          TIMESTAMPTZ,
    ADD COLUMN created_at            TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE app_user SET full_name = email WHERE full_name IS NULL;

ALTER TABLE app_user
    ALTER COLUMN full_name SET NOT NULL,
    ADD CONSTRAINT app_user_email_lower CHECK (email = lower(email)),
    ADD CONSTRAINT app_user_failed_nonnegative CHECK (failed_sign_ins >= 0),
    ADD CONSTRAINT app_user_provider_only CHECK (role = 'provider' OR provider_id IS NULL),
    -- a provider account belongs to the clinic of its provider record
    ADD CONSTRAINT app_user_provider_in_clinic
        FOREIGN KEY (provider_id, clinic_id) REFERENCES provider (provider_id, clinic_id);

-- One active account per provider record.
CREATE UNIQUE INDEX app_user_provider_account ON app_user (provider_id)
    WHERE active AND provider_id IS NOT NULL;

-- Bearer sessions. Only a keyed SHA-256 digest of each token is stored, never the token.
CREATE TABLE user_session (
    session_id    BIGSERIAL PRIMARY KEY,
    user_id       INT         NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
    token_hash    TEXT        NOT NULL UNIQUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at      TIMESTAMPTZ
);
CREATE INDEX user_session_user_idx ON user_session (user_id);

-- ---------------------------------------------------------------- appointments

ALTER TABLE appointment
    ADD COLUMN booked_by      INT REFERENCES app_user(user_id),
    ADD COLUMN arrived_at     TIMESTAMPTZ,
    ADD COLUMN seen_at        TIMESTAMPTZ,
    ADD COLUMN status_at      TIMESTAMPTZ,
    ADD COLUMN status_by      INT REFERENCES app_user(user_id),
    ADD COLUMN cancel_reason  TEXT,
    ADD COLUMN note           TEXT,
    ADD CONSTRAINT appointment_cancel_reason_length CHECK (char_length(cancel_reason) <= 80),
    ADD CONSTRAINT appointment_note_length CHECK (char_length(note) <= 500),
    -- the provider and the service belong to the appointment's clinic
    ADD CONSTRAINT appointment_provider_in_clinic
        FOREIGN KEY (provider_id, clinic_id) REFERENCES provider (provider_id, clinic_id),
    ADD CONSTRAINT appointment_service_in_clinic
        FOREIGN KEY (service_id, clinic_id) REFERENCES service (service_id, clinic_id);

-- Whether a reminder was sent now comes from the reminder table.
ALTER TABLE appointment DROP COLUMN reminder_sent;

-- Acceptance scenario 1, extended: a checked-in appointment holds the provider's time too.
ALTER TABLE appointment DROP CONSTRAINT appointment_no_double_booking;
ALTER TABLE appointment ADD CONSTRAINT appointment_no_double_booking EXCLUDE USING gist (
    provider_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
) WHERE (status IN ('booked', 'arrived', 'attended'));

CREATE INDEX appointment_patient_idx ON appointment (patient_ref_id, starts_at);

-- The history now records every change to an appointment, not only status changes:
-- check-in, reschedule, reassignment and closed follow-ups. It stays append-only.
ALTER TABLE attendance_event
    ALTER COLUMN new_status DROP NOT NULL,
    ADD COLUMN label  TEXT,
    ADD COLUMN tone   TEXT,
    ADD COLUMN detail TEXT;

UPDATE attendance_event
SET label = initcap(replace(new_status::text, '_', ' ')), tone = 'grey'
WHERE label IS NULL;

ALTER TABLE attendance_event
    ALTER COLUMN label SET NOT NULL,
    ALTER COLUMN tone  SET NOT NULL,
    ADD CONSTRAINT attendance_event_tone CHECK (tone IN ('teal', 'amber', 'red', 'grey', 'solid'));

CREATE TRIGGER attendance_event_append_only
    BEFORE UPDATE OR DELETE ON attendance_event
    FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- reminders (simulated)

-- One reminder per appointment. Queued 48 hours ahead, skipped when the booking is closer,
-- withdrawn on cancellation. Nothing in this table is ever delivered to a real person.
ALTER TABLE reminder DROP CONSTRAINT reminder_simulated_state_check;
ALTER TABLE reminder
    ADD COLUMN send_at     TIMESTAMPTZ,
    ADD COLUMN attempts    SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN changed_at  TIMESTAMPTZ,
    ADD CONSTRAINT reminder_simulated_state_check
        CHECK (simulated_state IN ('queued', 'sent', 'failed', 'skipped', 'withdrawn'));

UPDATE reminder SET send_at = queued_at WHERE send_at IS NULL;
ALTER TABLE reminder ALTER COLUMN send_at SET NOT NULL;

CREATE UNIQUE INDEX reminder_one_per_appointment ON reminder (appointment_id);
CREATE INDEX reminder_due_idx ON reminder (simulated_state, send_at);

-- ---------------------------------------------------------------- follow-ups

CREATE TYPE follow_up_reason AS ENUM ('no_show', 'late_cancelled', 'cancelled', 'provider_leave');

CREATE TABLE follow_up (
    follow_up_id    SERIAL PRIMARY KEY,
    appointment_id  INT              NOT NULL REFERENCES appointment(appointment_id) ON DELETE CASCADE,
    clinic_id       INT              NOT NULL REFERENCES clinic(clinic_id),
    reason          follow_up_reason NOT NULL,
    added_at        TIMESTAMPTZ      NOT NULL DEFAULT now(),
    closed_at       TIMESTAMPTZ,
    close_reason    TEXT,
    closed_by       INT REFERENCES app_user(user_id),
    CONSTRAINT follow_up_closed CHECK ((closed_at IS NULL) = (close_reason IS NULL)),
    CONSTRAINT follow_up_close_reason_length CHECK (char_length(close_reason) <= 120)
);
-- at most one open follow-up per appointment
CREATE UNIQUE INDEX follow_up_one_open ON follow_up (appointment_id) WHERE closed_at IS NULL;
CREATE INDEX follow_up_open_by_clinic ON follow_up (clinic_id, added_at DESC) WHERE closed_at IS NULL;

-- ---------------------------------------------------------------- policy, scenarios and demand

-- Policy settings (screen 25). Each change is also written to the audit log.
CREATE TABLE policy_setting (
    key         TEXT        PRIMARY KEY,
    value       JSONB       NOT NULL,
    changed_by  INT         REFERENCES app_user(user_id),
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO policy_setting (key, value) VALUES
    ('lateCancelHours',        '24'),
    ('bookingWindowWeeks',     '12'),
    ('noShowPromptMinutes',    '15'),
    ('reminderChannel',        '"sms"'),
    ('reminderHours',          '48'),
    ('reminderRetry',          '"once_1h"'),
    ('idleSignOutMinutes',     '30'),
    ('lockAfterFailedSignIns', '5');

-- Every capacity-planning run, stored with its assumptions and baseline and always
-- labelled an estimate (FR-10, acceptance scenario 5). Runs are never edited.
CREATE TABLE scenario_run (
    scenario_id           SERIAL      PRIMARY KEY,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by            INT         NOT NULL REFERENCES app_user(user_id),
    assumptions           JSONB       NOT NULL,
    baseline_assumptions  JSONB       NOT NULL,
    baseline              JSONB       NOT NULL,
    result                JSONB       NOT NULL,
    baseline_period       TEXT        NOT NULL,
    data_source           TEXT        NOT NULL,
    is_estimate           BOOLEAN     NOT NULL DEFAULT TRUE,
    CONSTRAINT scenario_run_is_estimate CHECK (is_estimate)
);

CREATE TRIGGER scenario_run_append_only
    BEFORE UPDATE OR DELETE ON scenario_run
    FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Requests that found no slot within 14 days: the source of the unserved-demand estimate (screen 19).
CREATE TABLE booking_request (
    request_id    BIGSERIAL PRIMARY KEY,
    clinic_id     INT  NOT NULL REFERENCES clinic(clinic_id),
    requested_on  DATE NOT NULL,
    outcome       TEXT NOT NULL DEFAULT 'unserved',
    CONSTRAINT booking_request_outcome CHECK (outcome IN ('booked', 'unserved'))
);
CREATE INDEX booking_request_clinic_day_idx ON booking_request (clinic_id, requested_on);

-- ---------------------------------------------------------------- audit

ALTER TABLE audit_event ADD COLUMN clinic_id INT REFERENCES clinic(clinic_id);
CREATE INDEX audit_event_user_time_idx   ON audit_event (user_id, occurred_at DESC);
CREATE INDEX audit_event_action_time_idx ON audit_event (action, occurred_at DESC);

CREATE TRIGGER audit_event_append_only
    BEFORE UPDATE OR DELETE ON audit_event
    FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- application state

-- Small facts about this database, such as when the synthetic data was generated.
CREATE TABLE app_meta (
    key         TEXT        PRIMARY KEY,
    value       JSONB       NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
