-- HACMS migration 003: the "arrived" (checked-in) appointment status.
-- ICT753 Industry Project (Project 03). Synthetic data only.
--
-- PostgreSQL will not use a new enum value until the transaction that added it has
-- committed, so this runs on its own, ahead of 004, which builds the no-overlap
-- constraint on the new value.

BEGIN;

ALTER TYPE appointment_status ADD VALUE IF NOT EXISTS 'arrived' AFTER 'booked';

COMMIT;
