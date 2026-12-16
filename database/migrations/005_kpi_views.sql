-- HACMS migration 005: KPI and reporting views, version 2.
-- ICT753 Industry Project (Project 03). Synthetic data only.
--
-- Each measure has one definition. The API (backend/app/kpi.py) applies the same rules, and
-- the test suite checks that the API and these views agree. Days are clinic-local dates.
--
--   eligible           attended + no-show + late-cancelled; cancellations made with notice are left out
--   no-show rate       no-shows / eligible
--   cancellation rate  (cancelled + late-cancelled) / all scheduled appointments with an outcome
--   utilisation        attended minutes / available minutes
--   available minutes  rostered minutes less breaks, the walk-in hold and leave (provider_capacity_day)
--   unused capacity    available minutes - attended minutes
--   median lead time   median whole days from booking to appointment, eligible appointments only
--   average delay      mean minutes from scheduled start to seen, where a seen time was recorded

BEGIN;

-- One row per appointment that has an outcome.
CREATE VIEW v_appointment_outcome AS
SELECT a.appointment_id,
       a.clinic_id,
       a.provider_id,
       a.service_id,
       a.starts_at,
       s.name                                                          AS service_name,
       (a.starts_at AT TIME ZONE c.timezone)::date                     AS day,
       EXTRACT(ISODOW FROM a.starts_at AT TIME ZONE c.timezone)::int   AS weekday,
       EXTRACT(HOUR   FROM a.starts_at AT TIME ZONE c.timezone)::int   AS hour,
       GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (a.starts_at - a.booked_at)) / 86400))::int AS lead_days,
       a.status,
       ROUND(EXTRACT(EPOCH FROM (a.ends_at - a.starts_at)) / 60)::int  AS scheduled_minutes,
       COALESCE(r.simulated_state = 'sent', FALSE)                     AS reminder_sent,
       CASE WHEN a.status = 'attended' AND a.seen_at IS NOT NULL
            THEN GREATEST(0, EXTRACT(EPOCH FROM (a.seen_at - a.starts_at)) / 60)
       END                                                             AS delay_minutes
FROM appointment a
JOIN clinic  c ON c.clinic_id  = a.clinic_id
JOIN service s ON s.service_id = a.service_id
LEFT JOIN reminder r ON r.appointment_id = a.appointment_id
WHERE a.status IN ('attended', 'no_show', 'late_cancelled', 'cancelled');

-- Monthly measures per clinic, on the definitions above.
CREATE VIEW v_clinic_month_kpi AS
WITH outcome AS (
    SELECT clinic_id,
           DATE_TRUNC('month', day)::date                                        AS month,
           COUNT(*)                                                              AS scheduled,
           COUNT(*) FILTER (WHERE status <> 'cancelled')                         AS eligible,
           COUNT(*) FILTER (WHERE status = 'no_show')                            AS no_shows,
           COUNT(*) FILTER (WHERE status IN ('cancelled', 'late_cancelled'))     AS cancellations,
           COALESCE(SUM(scheduled_minutes) FILTER (WHERE status = 'attended'), 0) AS occupied_minutes,
           PERCENTILE_CONT(0.5) WITHIN GROUP (
               ORDER BY CASE WHEN status <> 'cancelled' THEN lead_days END)      AS median_lead_days,
           AVG(delay_minutes)                                                    AS average_delay_minutes
    FROM v_appointment_outcome
    GROUP BY clinic_id, DATE_TRUNC('month', day)
),
capacity AS (
    SELECT clinic_id,
           DATE_TRUNC('month', day)::date AS month,
           SUM(available_minutes)         AS available_minutes
    FROM provider_capacity_day
    GROUP BY clinic_id, DATE_TRUNC('month', day)
)
SELECT o.clinic_id,
       o.month,
       o.scheduled,
       o.eligible,
       o.no_shows,
       o.cancellations,
       ROUND(100.0 * o.no_shows      / NULLIF(o.eligible, 0), 2)              AS no_show_rate_pct,
       ROUND(100.0 * o.cancellations / NULLIF(o.scheduled, 0), 2)             AS cancellation_rate_pct,
       o.occupied_minutes,
       COALESCE(k.available_minutes, 0)                                       AS available_minutes,
       ROUND(100.0 * o.occupied_minutes / NULLIF(k.available_minutes, 0), 2)  AS utilisation_pct,
       GREATEST(COALESCE(k.available_minutes, 0) - o.occupied_minutes, 0)    AS unused_minutes,
       o.median_lead_days,
       ROUND(o.average_delay_minutes, 1)                                      AS average_delay_minutes
FROM outcome o
LEFT JOIN capacity k ON k.clinic_id = o.clinic_id AND k.month = o.month;

-- An appointment with the names the screens show. The API reads appointments through this view.
CREATE VIEW v_appointment_detail AS
SELECT a.appointment_id,
       a.clinic_id,
       c.name                            AS clinic_name,
       c.short_name                      AS clinic_short,
       c.timezone,
       a.service_id,
       s.name                            AS service_name,
       s.short_name                      AS service_short,
       a.provider_id,
       p.full_name                       AS provider_code,
       p.discipline                      AS provider_discipline,
       a.patient_ref_id,
       pr.display_code                   AS patient_code,
       a.starts_at,
       a.ends_at,
       a.booked_at,
       a.booked_by,
       COALESCE(u.full_name, 'System')   AS booked_by_name,
       a.status,
       a.arrived_at,
       a.seen_at,
       a.status_at,
       a.status_by,
       a.cancel_reason,
       a.note,
       r.channel                         AS reminder_channel,
       r.simulated_state                 AS reminder_status,
       r.send_at                         AS reminder_send_at
FROM appointment a
JOIN clinic      c  ON c.clinic_id       = a.clinic_id
JOIN service     s  ON s.service_id      = a.service_id
JOIN provider    p  ON p.provider_id     = a.provider_id
JOIN patient_ref pr ON pr.patient_ref_id = a.patient_ref_id
LEFT JOIN app_user u ON u.user_id        = a.booked_by
LEFT JOIN reminder r ON r.appointment_id = a.appointment_id;

COMMIT;
