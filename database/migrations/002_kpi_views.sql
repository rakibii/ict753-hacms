-- HACMS KPI views.
-- Each KPI is defined once here and reused by every dashboard, so two clinics
-- are always compared on the same basis. Denominators and exclusions are explicit.

BEGIN;

-- An appointment is "eligible" for rate calculations once its start time has passed.
-- Cancellations are counted separately and are NOT part of the no-show denominator.
CREATE OR REPLACE VIEW v_eligible_appointment AS
SELECT a.*,
       EXTRACT(EPOCH FROM (a.ends_at - a.starts_at)) / 60 AS scheduled_minutes,
       DATE_TRUNC('day',  a.starts_at)                    AS day,
       DATE_TRUNC('month', a.starts_at)                   AS month,
       EXTRACT(ISODOW FROM a.starts_at)                   AS weekday,
       EXTRACT(DAY FROM (a.starts_at - a.booked_at))      AS lead_time_days
FROM appointment a
WHERE a.starts_at < now()
  AND a.status IN ('attended', 'no_show', 'late_cancelled');

-- no-show rate = no-show appointments / eligible scheduled appointments
CREATE OR REPLACE VIEW v_no_show_rate AS
SELECT clinic_id,
       provider_id,
       service_id,
       month,
       COUNT(*)                                                  AS eligible_appointments,
       COUNT(*) FILTER (WHERE status = 'no_show')                AS no_shows,
       ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'no_show')
             / NULLIF(COUNT(*), 0), 2)                           AS no_show_rate_pct
FROM v_eligible_appointment
GROUP BY clinic_id, provider_id, service_id, month;

-- utilisation = occupied appointment minutes / available appointment minutes
CREATE OR REPLACE VIEW v_utilisation AS
WITH available AS (
    SELECT p.clinic_id,
           r.provider_id,
           DATE_TRUNC('month', r.starts_at) AS month,
           SUM(EXTRACT(EPOCH FROM (r.ends_at - r.starts_at)) / 60) AS available_minutes
    FROM roster_session r
    JOIN provider p ON p.provider_id = r.provider_id
    WHERE r.session_type = 'clinic'
    GROUP BY p.clinic_id, r.provider_id, DATE_TRUNC('month', r.starts_at)
),
occupied AS (
    SELECT clinic_id, provider_id, month,
           SUM(scheduled_minutes) FILTER (WHERE status = 'attended') AS occupied_minutes
    FROM v_eligible_appointment
    GROUP BY clinic_id, provider_id, month
)
SELECT av.clinic_id,
       av.provider_id,
       av.month,
       av.available_minutes,
       COALESCE(oc.occupied_minutes, 0)                             AS occupied_minutes,
       av.available_minutes - COALESCE(oc.occupied_minutes, 0)      AS unused_minutes,
       ROUND(100.0 * COALESCE(oc.occupied_minutes, 0)
             / NULLIF(av.available_minutes, 0), 2)                  AS utilisation_pct
FROM available av
LEFT JOIN occupied oc
       ON oc.provider_id = av.provider_id AND oc.month = av.month;

-- cancellation rate and median booking lead time
CREATE OR REPLACE VIEW v_booking_profile AS
SELECT clinic_id,
       month,
       COUNT(*)                                                     AS eligible_appointments,
       COUNT(*) FILTER (WHERE status = 'late_cancelled')            AS late_cancellations,
       ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'late_cancelled')
             / NULLIF(COUNT(*), 0), 2)                              AS cancellation_rate_pct,
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY lead_time_days)  AS median_lead_time_days
FROM v_eligible_appointment
GROUP BY clinic_id, month;

COMMIT;
