"""The six acceptance scenarios of the Project 03 brief, run through the HTTP API against PostgreSQL."""
from __future__ import annotations

import threading
from datetime import timedelta

import pytest
from sqlalchemy import text

from app import clock
from tests.conftest import AYLIN, DANA, MARCUS, PRIYA, TOMAS, Session, free_slot

TZ = clock.zone("Australia/Sydney")
DAYS = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"]


def count(database, sql: str, **params) -> int:
    with database.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def book(session, provider_id: int, service_id: int, slot: dict, patient_id: int = 42):
    return session.post("/appointments", {"serviceId": service_id, "providerId": provider_id, "patientId": patient_id,
                                          "startAt": slot["startAt"], "queueReminder": True})


# ---------------------------------------------------------------- scenario 1: booking and double-booking

def test_scenario_1_booking_then_duplicate_is_rejected_without_writing(as_user, database):
    dana = as_user(DANA)
    provider_id, slot = free_slot(dana, [1, 3, 4], 2, DAYS[3:])  # more than 48 hours away, so a reminder is queued
    before = count(database, "SELECT count(*) FROM appointment")

    first = book(dana, provider_id, 2, slot)
    assert first.status_code == 201, first.text
    created = first.json()
    assert created["appointment"]["status"] == "booked"
    assert created["location"] == f"/appointments/{created['appointment']['id']}"
    assert created["reminder"]["status"] == "queued"
    assert [w["label"] for w in created["writes"]] == ["Appointment saved", "Status history appended", "Audit entry written"]

    second = book(dana, provider_id, 2, slot, patient_id=43)
    assert second.status_code == 409
    body = second.json()
    assert body["detail"] == f"provider {provider_id} already has an appointment in that period"
    assert body["conflict"]["startAt"] == slot["startAt"]
    assert count(database, "SELECT count(*) FROM appointment") == before + 1, "the rejected booking wrote nothing"
    denied = count(database, """SELECT count(*) FROM audit_event WHERE action = 'appointment:create' AND outcome = 'denied'
                                AND detail->>'reason' = 'double booking'""")
    assert denied >= 1, "the rejected attempt is in the audit log"

    history = dana.get(f"/appointments/{created['appointment']['id']}/history").json()
    assert [h["label"] for h in history][-2:] == ["Booked", "Reminder queued (SMS)"]


def test_scenario_1_simultaneous_bookings_only_one_succeeds(client, as_user, database):
    """NFR-3: two receptionists confirm the same slot at the same moment."""
    dana, grace = as_user(DANA), as_user("g.okafor@example.test")
    provider_id, slot = free_slot(dana, [3, 4, 1], 2, DAYS[2:])
    barrier = threading.Barrier(2)
    results: list[int] = []

    def attempt(session, patient):
        barrier.wait()
        results.append(book(session, provider_id, 2, slot, patient).status_code)

    threads = [threading.Thread(target=attempt, args=(s, p)) for s, p in ((dana, 50), (grace, 51))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [201, 409]
    start = clock.parse_iso(slot["startAt"])
    assert count(database, """SELECT count(*) FROM appointment WHERE provider_id = :p AND starts_at = :s
                              AND status = 'booked'""", p=provider_id, s=start) == 1


def test_the_database_itself_refuses_an_overlap(database):
    """The exclusion constraint holds even for a write that skips the API."""
    with database.connect() as conn:
        appt = conn.execute(text("""SELECT * FROM appointment WHERE status = 'booked' AND starts_at > now()
                                    ORDER BY appointment_id LIMIT 1""")).mappings().first()
    with pytest.raises(Exception) as caught:
        with database.begin() as conn:
            conn.execute(text("""INSERT INTO appointment (clinic_id, service_id, provider_id, patient_ref_id, starts_at,
                                 ends_at, booked_at) VALUES (:c, :s, :p, 1, :a, :b, :booked)"""),
                         {"c": appt["clinic_id"], "s": appt["service_id"], "p": appt["provider_id"],
                          "a": appt["starts_at"] + timedelta(minutes=5), "b": appt["ends_at"] + timedelta(minutes=5),
                          "booked": appt["starts_at"] - timedelta(days=1)})
    assert getattr(caught.value.orig, "sqlstate", None) == "23P01"


def test_demo_race_makes_the_next_booking_lose(as_user):
    dana = as_user(DANA)
    provider_id, slot = free_slot(dana, [4, 3, 1], 2, DAYS[3:])
    assert dana.post("/demo/race", {"on": True}).json() == {"raceNextBooking": True}
    lost = book(dana, provider_id, 2, slot)
    assert lost.status_code == 409
    assert dana.get("/demo/state").json() == {"raceNextBooking": False}


def test_cancelled_slot_can_be_booked_again(as_user):
    dana = as_user(DANA)
    provider_id, slot = free_slot(dana, [1, 3, 4], 2, DAYS[4:])
    first = book(dana, provider_id, 2, slot).json()["appointment"]
    assert dana.post(f"/appointments/{first['id']}/cancel", {"reason": "Patient request"}).status_code == 200
    again = book(dana, provider_id, 2, slot, patient_id=99)
    assert again.status_code == 201


def test_invalid_slots_are_422_with_a_field(as_user):
    dana = as_user(DANA)
    walk_in = clock.iso(clock.at("2026-12-09", "12:20", TZ))
    res = dana.post("/appointments", {"serviceId": 2, "providerId": 1, "patientId": 1, "startAt": walk_in})
    assert res.status_code == 422 and res.json()["field"] == "slot"
    assert "walk-ins" in res.json()["detail"]
    res = dana.post("/appointments", {"serviceId": 2, "providerId": 1, "patientCode": "PT-99999",
                                      "startAt": clock.iso(clock.at("2026-12-09", "09:00", TZ))})
    assert res.status_code == 422 and res.json()["field"] == "patient"


# ---------------------------------------------------------------- reschedule, cancel, check-in, outcomes

def test_reschedule_moves_the_booking_and_records_both_times(as_user):
    dana = as_user(DANA)
    provider_id, slot = free_slot(dana, [3, 4], 2, DAYS[1:])
    appt = book(dana, provider_id, 2, slot).json()["appointment"]
    _, target = free_slot(dana, [provider_id], 2, ["2026-12-17", "2026-12-18"])
    moved = dana.post(f"/appointments/{appt['id']}/reschedule", {"providerId": provider_id, "startAt": target["startAt"]})
    assert moved.status_code == 201, moved.text
    assert moved.json()["startAt"] == target["startAt"]
    history = dana.get(f"/appointments/{appt['id']}/history").json()
    assert history[0]["label"] == "Rescheduled" and "→" in history[0]["detail"]


def test_cancellation_notice_decides_cancelled_or_late_cancelled(as_user, database):
    dana = as_user(DANA)
    # tomorrow afternoon: more than 24 hours away -> cancelled
    far = free_slot(dana, [1, 3, 4], 2, ["2026-12-10", "2026-12-11"])
    a = book(dana, far[0], 2, far[1]).json()["appointment"]
    res = dana.post(f"/appointments/{a['id']}/cancel", {"reason": "Patient request"})
    assert res.json()["status"] == "cancelled"
    assert res.json()["reminder"]["status"] == "withdrawn"
    # later today: less than 24 hours -> late cancelled, and a follow-up is added
    near = free_slot(dana, [1, 3, 4], 2, ["2026-12-08"])
    b = book(dana, near[0], 2, near[1]).json()["appointment"]
    res = dana.post(f"/appointments/{b['id']}/cancel", {"reason": "Unwell"})
    assert res.json()["status"] == "late_cancelled"
    assert count(database, "SELECT count(*) FROM follow_up WHERE appointment_id = :id AND closed_at IS NULL", id=b["id"]) == 1


def test_attended_before_start_needs_an_override_and_a_reason(as_user):
    dana = as_user(DANA)
    provider_id, slot = free_slot(dana, [1, 3, 4], 2, ["2026-12-08"])
    appt = book(dana, provider_id, 2, slot).json()["appointment"]
    assert dana.post(f"/appointments/{appt['id']}/check-in").json()["status"] == "arrived"
    res = dana.post(f"/appointments/{appt['id']}/outcome", {"outcome": "attended"})
    assert res.status_code == 422 and res.json()["field"] == "override"
    res = dana.post(f"/appointments/{appt['id']}/outcome", {"outcome": "attended", "override": True})
    assert res.status_code == 422 and res.json()["field"] == "note"
    res = dana.post(f"/appointments/{appt['id']}/outcome", {"outcome": "attended", "override": True,
                                                             "note": "Seen early, the previous patient did not come"})
    assert res.status_code == 200
    assert res.json()["history"][0]["detail"].startswith("Override before start")


def test_provider_records_attended_only_for_their_own_patients(as_user):
    aylin = as_user(AYLIN)
    sessions = aylin.get("/me/sessions?date=2026-12-08").json()
    assert sessions["provider"]["code"] == "Provider 01"
    own = [r for r in sessions["rows"] if r["kind"] == "appointment"]
    assert own, "Provider 01 has appointments today"
    res = aylin.post(f"/appointments/{own[0]['appointment']['id']}/outcome", {"outcome": "no_show"})
    assert res.status_code in (422,)
    dana = as_user(DANA)
    other = next(r["appointment"] for r in dana.get("/dashboard/today").json()["rows"]
                 if r["appointment"]["providerId"] != 1)
    assert aylin.get(f"/appointments/{other['id']}").status_code == 403


# ---------------------------------------------------------------- scenario 2: leave over booked appointments

def test_scenario_2_leave_is_pending_until_every_appointment_has_a_decision(as_user, database):
    marcus = as_user(MARCUS)
    start = clock.at("2026-12-10", "08:00", TZ)
    end = clock.at("2026-12-10", "18:00", TZ)
    before = count(database, "SELECT count(*) FROM appointment")
    res = marcus.post("/providers/3/leave", {"startAt": clock.iso(start), "endAt": clock.iso(end)})
    assert res.status_code == 201, res.text
    leave, conflicts = res.json()["leave"], res.json()["conflicts"]
    assert conflicts, "Provider 03 has booked appointments that day"
    assert leave["status"] == "pending"

    view = marcus.get(f"/leave/{leave['id']}/conflicts").json()
    assert len(view["conflicts"]) == len(conflicts)
    partial = {str(conflicts[0]["id"]): {"type": "reschedule"}}
    res = marcus.post(f"/leave/{leave['id']}/apply", {"decisions": partial})
    if len(conflicts) > 1:
        assert res.status_code == 422 and res.json()["missing"]

    decisions = {}
    for c in view["conflicts"]:
        if c["options"]:
            decisions[str(c["appointment"]["id"])] = {"type": "reassign", "providerId": c["options"][0]["providerId"]}
        else:
            decisions[str(c["appointment"]["id"])] = {"type": "reschedule"}
    res = marcus.post(f"/leave/{leave['id']}/apply", {"decisions": decisions})
    assert res.status_code == 200, res.text
    assert res.json()["leave"]["status"] == "applied"
    assert count(database, "SELECT count(*) FROM appointment") == before, "nothing is deleted"
    moved = [int(k) for k, v in decisions.items() if v["type"] == "reschedule"]
    if moved:
        assert count(database, """SELECT count(*) FROM follow_up WHERE reason = 'provider_leave' AND closed_at IS NULL
                                  AND appointment_id = ANY(:ids)""", ids=moved) == len(moved)


def test_a_roster_change_that_strands_bookings_is_refused(as_user):
    marcus = as_user(MARCUS)
    res = marcus.put("/providers/1/roster", {"days": [{"weekday": 1, "start": "08:30", "end": "10:00"}]})
    assert res.status_code == 409
    assert "Nothing was changed" in res.json()["detail"] and res.json()["conflicts"]


# ---------------------------------------------------------------- scenario 3: a no-show updates everything

@pytest.fixture
def late_morning():
    """Two hours later than the pinned 09:12, when some morning appointments are overdue for an outcome."""
    clock.set_now(clock.now() + timedelta(hours=2))
    yield
    clock.set_now(clock.now() - timedelta(hours=2))


def test_scenario_3_no_show_updates_dashboard_history_and_follow_ups(client, late_morning):
    dana = Session(client, DANA)  # a fresh sign-in: the jump forward idles out older sessions
    before = dana.get("/dashboard/today").json()
    target = next(r["appointment"] for r in before["rows"] if r["action"] == "record_outcome")
    res = dana.post(f"/appointments/{target['id']}/outcome", {"outcome": "no_show"})
    assert res.status_code == 200, res.text
    assert res.json()["history"][0]["label"] == "No-show recorded"
    after = dana.get("/dashboard/today").json()
    row = next(r for r in after["rows"] if r["appointment"]["id"] == target["id"])
    assert row["appointment"]["status"] == "no_show" and row["action"] == "view_history"
    assert after["followUps"] == before["followUps"] + 1
    assert any(f["appointment"]["id"] == target["id"] for f in dana.get("/follow-ups").json())


# ---------------------------------------------------------------- scenario 4: two clinics, one definition

def test_scenario_4_two_clinics_compared_on_the_same_definitions(as_user, database):
    marcus = as_user(MARCUS)
    res = marcus.get("/kpis?clinics=1,2&period=12m")
    assert res.status_code == 200
    k = res.json()
    assert [c["clinicId"] for c in k["perClinic"]] == [1, 2]
    for c in k["perClinic"]:
        assert 0.1 < c["kpi"]["noShowRate"] < 0.4
        assert 0.3 < c["kpi"]["utilisation"] < 0.8
    # The API and the SQL view agree on every clinic-month (one definition, two implementations).
    with database.connect() as conn:
        view = {(r["clinic_id"], r["month"].isoformat()[:7]): r for r in conn.execute(text(
            "SELECT * FROM v_clinic_month_kpi WHERE month >= '2026-06-01' AND month < '2026-12-01'")).mappings()}
    for month in ("2026-06", "2026-09", "2026-11"):
        for cid in (1, 2):
            api = marcus.get(f"/kpis?clinics={cid}&period=12m").json()
            monthly = next(m for m in api["byMonth"] if m["month"] == month)
            assert monthly["rates"][str(cid)] == pytest.approx(float(view[(cid, month)]["no_show_rate_pct"]) / 100, abs=5e-5)


def test_kpis_filter_by_provider_weekday_and_lead_time(as_user):
    """FR-9: each filter splits the same appointments, and agrees with the breakdown of the clinic."""
    marcus = as_user(MARCUS)
    whole = marcus.get("/kpis?clinics=1").json()
    detail = marcus.get("/kpis/breakdown?clinic=1").json()
    assert [whole[key] for key in ("provider", "weekday", "lead")] == [None, None, "all"]
    assert {p["clinicId"] for p in whole["providers"]} == {1}

    by_provider = {p["id"]: marcus.get(f"/kpis?clinics=1&provider={p['id']}").json()["totals"] for p in whole["providers"]}
    assert sum(t["eligible"] for t in by_provider.values()) == whole["totals"]["eligible"]
    for row in detail["byProvider"]:
        totals = by_provider[row["providerId"]]
        assert totals["eligible"] == row["appointments"]
        for key in ("noShowRate", "utilisation", "unusedHours"):
            assert totals[key] == pytest.approx(row[key])

    by_weekday = [marcus.get(f"/kpis?clinics=1&weekday={day}").json() for day in range(1, 8)]
    assert sum(k["totals"]["eligible"] for k in by_weekday) == whole["totals"]["eligible"]
    assert sum(k["totals"]["unusedHours"] for k in by_weekday) == pytest.approx(whole["totals"]["unusedHours"])
    assert [k["byWeekday"] for k in by_weekday if k["byWeekday"]] == [[d] for d in whole["byWeekday"]]

    by_lead = [marcus.get(f"/kpis?clinics=1&lead={key}").json()["totals"] for key in ("0-2", "3-7", "8-14", "15-28", "29-plus")]
    for totals, band in zip(by_lead, detail["byLead"], strict=True):
        assert totals["eligible"] == band["eligible"] and totals["noShowRate"] == pytest.approx(band["rate"])
    # Rostered time has no lead time, so the bands' shares of it add up to the clinic's utilisation.
    assert sum(t["utilisation"] for t in by_lead) == pytest.approx(whole["totals"]["utilisation"])

    both = marcus.get("/kpis?clinics=1&provider=1&weekday=1&lead=8-14").json()
    assert 0 < both["totals"]["eligible"] < by_provider[1]["eligible"]


@pytest.mark.parametrize("query, field", [("provider=999", "provider"), ("provider=abc", "provider"), ("weekday=8", "weekday"),
                                          ("weekday=0", "weekday"), ("lead=10", "lead")])
def test_kpi_filters_refuse_values_that_do_not_exist(as_user, query, field):
    res = as_user(MARCUS).get(f"/kpis?clinics=1&{query}")
    assert res.status_code == 422 and res.json()["field"] == field


def test_kpi_provider_must_be_at_a_selected_clinic(as_user):
    marcus = as_user(MARCUS)
    gosford = next(p["id"] for p in marcus.get("/kpis?clinics=2").json()["providers"])
    assert marcus.get(f"/kpis?clinics=2&provider={gosford}").status_code == 200
    assert marcus.get(f"/kpis?clinics=1&provider={gosford}").status_code == 422


def test_kpi_export_names_its_filters(as_user):
    text_ = as_user(MARCUS).get("/kpis/export.csv?clinics=1&provider=1&weekday=2&lead=29-plus").text
    assert "service: all · provider: Provider 01 · weekday: Tuesday · lead time: 29+ days" in text_.splitlines()[0]


def test_kpi_export_is_csv(as_user):
    res = as_user(MARCUS).get("/kpis/export.csv?clinics=1,2")
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/csv")
    lines = res.text.splitlines()
    assert lines[1].startswith("clinic,eligible_appointments,no_show_rate_pct")
    assert lines[-1].startswith("All selected clinics,")


# ---------------------------------------------------------------- scenario 5: a reminder-policy scenario

def test_scenario_5_scenario_is_stored_with_its_assumptions_as_an_estimate(as_user, database):
    marcus = as_user(MARCUS)
    baseline = marcus.get("/scenarios/baseline").json()
    run = marcus.post("/scenarios", {"reminderCoverage": 0.95, "reviewMinutes": 20,
                                     "walkInSlots": baseline["assumptions"]["walkInSlots"], "overbooking": False})
    assert run.status_code == 201, run.text
    r = run.json()
    assert r["assumptions"]["reminderCoverage"] == 0.95
    assert r["baselineAssumptions"] == baseline["assumptions"]
    assert r["result"]["noShowRate"] < r["baseline"]["noShowRate"]
    assert marcus.get("/scenarios").json()[0]["id"] == r["id"]
    csv = marcus.get(f"/scenarios/{r['id']}/export.csv").text
    assert "ESTIMATE, not a measured outcome" in csv
    assert count(database, "SELECT count(*) FROM scenario_run WHERE NOT is_estimate") == 0
    with database.connect() as conn, pytest.raises(Exception):
        with conn.begin():
            conn.execute(text("UPDATE scenario_run SET baseline_period = 'edited' WHERE scenario_id = :id"), {"id": r["id"]})


# ---------------------------------------------------------------- scenario 6: an unauthorised edit

def test_scenario_6_cross_clinic_edit_is_denied_and_logged(as_user, database):
    dana, tomas, priya = as_user(DANA), as_user(TOMAS), as_user(PRIYA)
    gosford = next(r["appointment"] for r in tomas.get("/dashboard/today").json()["rows"])
    res = dana.post(f"/appointments/{gosford['id']}/cancel", {"reason": "Patient request"})
    assert res.status_code == 403
    assert res.json()["detail"] == "not permitted", "the refusal names nothing about the record"
    assert "Gosford" not in res.text and gosford["patientCode"] not in res.text
    assert tomas.get(f"/appointments/{gosford['id']}").json()["status"] == gosford["status"], "nothing changed"
    denied = priya.get(f"/audit?outcome=denied&user={dana.user['id']}").json()
    assert any(e["action"] == "appointment:update" and e["entityId"] == str(gosford["id"]) for e in denied)


def test_reading_another_clinics_dashboard_is_denied(as_user):
    assert as_user(DANA).get("/dashboard/today?clinic=2").status_code == 403


def test_history_and_audit_are_append_only(database):
    with database.connect() as conn:
        for sql in ("UPDATE attendance_event SET label = 'x' WHERE event_id = 1",
                    "DELETE FROM audit_event WHERE audit_id = 1"):
            with pytest.raises(Exception) as caught:
                with conn.begin():
                    conn.execute(text(sql))
            assert "append-only" in str(caught.value)
