"""Business rules that need no database: scheduling, KPI definitions, the scenario model, RBAC."""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app import clock
from app.fmt import describe_assumptions
from app.kpi import Rec, kpi_values, no_show_by_lead, period_range
from app.rbac import ADMINISTRATOR, CLINIC_MANAGER, PROVIDER, RECEPTION, may
from app.reference import Booking
from app.scenario import Baseline, run_model
from app.scheduling import (
    find_overlap, free_intervals, merge_intervals, rostered_minutes, service_minutes, slot_count, slot_problem, slots_for,
)
from app.seed.generate import reference
from app.seed.rng import gamma2, hash_string, int_between, make_rng, poisson
from app.util import js_round, median

TZ = clock.zone("Australia/Sydney")
NOW = clock.at("2026-12-08", "09:12", TZ)  # Tuesday
REF = reference()


def at(key: str, hm: str) -> datetime:
    return clock.at(key, hm, TZ)


def booking(i: int, start: str, end: str, status: str = "booked", provider: int = 1, day: str = "2026-12-09") -> Booking:
    return Booking(i, provider, at(day, start), at(day, end), status)


# ---------------------------------------------------------------- the no-overlap rule (scenario 1)

@pytest.mark.parametrize("start,end", [("09:00", "09:20"), ("09:10", "09:30"), ("08:50", "09:05"), ("08:00", "10:00")])
def test_overlapping_times_clash(start, end):
    held = [booking(1, "09:00", "09:20")]
    assert find_overlap(held, at("2026-12-09", start), at("2026-12-09", end)) is not None


def test_adjacent_times_do_not_clash():
    held = [booking(1, "09:00", "09:20")]
    assert find_overlap(held, at("2026-12-09", "09:20"), at("2026-12-09", "09:40")) is None
    assert find_overlap(held, at("2026-12-09", "08:40"), at("2026-12-09", "09:00")) is None


@pytest.mark.parametrize("status,clashes", [("booked", True), ("arrived", True), ("attended", True),
                                            ("cancelled", False), ("late_cancelled", False), ("no_show", False)])
def test_only_active_statuses_hold_time(status, clashes):
    held = [booking(1, "09:00", "09:20", status)]
    assert (find_overlap(held, at("2026-12-09", "09:00"), at("2026-12-09", "09:20")) is not None) is clashes


def test_rescheduling_ignores_the_appointment_being_moved():
    held = [booking(7, "09:00", "09:20")]
    assert find_overlap(held, at("2026-12-09", "09:10"), at("2026-12-09", "09:30"), exclude_id=7) is None


# ---------------------------------------------------------------- rosters, holds and slots

def test_merge_intervals():
    assert merge_intervals([(10, 20), (0, 5), (5, 8), (15, 30)]) == [(0, 8), (10, 30)]


def test_rostered_minutes_less_break_and_walk_in_hold():
    provider = REF.providers[1]
    # Tuesday 08:30-17:00 (510 min) less the 12:00-13:00 walk-in hold, which covers the 12:30 break
    assert rostered_minutes(REF, provider, "2026-12-08", []) == 510 - 60
    # Wednesday 08:30-13:00 less the walk-in hold
    assert rostered_minutes(REF, provider, "2026-12-09", []) == 270 - 60
    # Saturday: Woy Woy is closed
    assert rostered_minutes(REF, provider, "2026-12-12", []) == 0


def test_leave_reduces_rostered_minutes():
    provider = REF.providers[1]
    leave = [(at("2026-12-08", "13:00"), at("2026-12-08", "15:00"))]
    assert rostered_minutes(REF, provider, "2026-12-08", leave) == 450 - 120


def test_free_intervals_and_slot_count():
    provider = REF.providers[1]
    held = [booking(1, "09:00", "09:45", day="2026-12-08")]
    free = free_intervals(REF, provider, "2026-12-08", [], held)
    assert free[0] == (clock.hm_to_minutes("08:30"), clock.hm_to_minutes("09:00"))
    assert free[1][0] == clock.hm_to_minutes("09:45")
    assert slot_count([(0, 59), (100, 140)]) == 2 + 2


def test_slots_skip_holds_and_mark_taken_times():
    held = [booking(1, "09:00", "09:20", day="2026-12-09")]
    result = slots_for(REF, 1, 2, "2026-12-09", NOW, 12, held, [])
    assert result["rostered"] and result["duration"] == 20
    starts = {clock.minutes_to_hm(clock.minutes_of_day(clock.parse_iso(s["startAt"]), TZ)): s for s in result["slots"]}
    assert starts["09:10"]["available"] is False and starts["09:10"]["reason"] == "taken"
    assert not any("12:00" <= hm < "13:00" for hm in starts), "the walk-in hold is never offered"
    assert starts["08:30"]["available"] is True


def test_past_slots_are_not_offered_today():
    result = slots_for(REF, 1, 2, "2026-12-08", NOW, 12, [], [])
    first = clock.minutes_of_day(clock.parse_iso(result["slots"][0]["startAt"]), TZ)
    assert first >= clock.hm_to_minutes("09:12")


def test_slots_beyond_the_booking_window_are_greyed():
    result = slots_for(REF, 1, 2, "2027-04-06", NOW, 12, [], [])
    assert result["slots"] and all(s["reason"] == "window" for s in result["slots"])


@pytest.mark.parametrize("hm,day,expected", [
    ("12:30", "2026-12-09", "That time is held for walk-ins and cannot be booked ahead."),
    ("07:00", "2026-12-09", "That time falls outside Provider 01's roster."),
    ("09:00", "2026-12-12", "Provider 01 is not rostered on that day."),
    ("08:00", "2026-12-08", "That time has already passed."),
    ("09:00", "2027-06-01", "That date is past the 12-week booking window."),
])
def test_slot_problems(hm, day, expected):
    assert slot_problem(REF, 1, 2, at(day, hm), NOW, 12, []) == expected


def test_break_is_refused():
    # Provider 01 works 08:30-17:00 on Mondays with a 12:30 break; move the walk-in hold away to expose it
    ref = reference()
    ref.clinics[1].walk_in_slots = 0
    assert slot_problem(ref, 1, 2, at("2026-12-14", "12:30"), NOW, 12, []) == "That time overlaps Provider 01's break."


def test_a_provider_must_offer_the_service():
    # Provider 02 is a physiotherapist; service 2 is a GP review
    assert slot_problem(REF, 2, 2, at("2026-12-09", "09:00"), NOW, 12, []) == "Provider 02 does not offer Review."


def test_service_length_applies_from_its_date():
    service = REF.services[2]
    service.durations = [("2026-01-01", 20), ("2026-12-15", 15)]
    assert service_minutes(service, "2026-12-14") == 20
    assert service_minutes(service, "2026-12-15") == 15
    service.durations = [("2026-01-01", 20)]


# ---------------------------------------------------------------- KPI definitions (scenario 4)

def rec(status: str, minutes: int = 20, lead: int = 3, delay: float | None = None) -> Rec:
    return Rec(1, 1, "Review", "2026-11-02", 1, 9, lead, status, minutes, False, delay)


def test_kpi_definitions():
    records = [rec("attended", 20, 1, 4.0), rec("attended", 40, 5, 6.0), rec("no_show", 20, 30),
               rec("late_cancelled", 20, 2), rec("cancelled", 20, 9)]
    k = kpi_values(records, [(1, 1, "2026-11-02", 120)])
    assert k["scheduled"] == 5
    assert k["eligible"] == 4, "cancellations with notice are left out of the no-show denominator"
    assert k["noShowRate"] == pytest.approx(1 / 4)
    assert k["cancellationRate"] == pytest.approx(2 / 5)
    assert k["utilisation"] == pytest.approx(60 / 120)
    assert k["unusedHours"] == pytest.approx(1.0)
    assert k["medianLeadDays"] == pytest.approx(3.5)  # eligible leads 1, 2, 5, 30
    assert k["averageDelayMinutes"] == pytest.approx(5.0)


def test_median():
    assert median([1, 2, 5, 30]) == 3.5
    assert median([3]) == 3
    assert median([]) == 0


def test_lead_bands_cover_every_eligible_appointment():
    bands = no_show_by_lead([rec("attended", lead=0), rec("no_show", lead=3), rec("attended", lead=40), rec("cancelled")])
    assert sum(b["eligible"] for b in bands) == 3
    assert bands[1]["rate"] == 1.0


def test_period_ends_yesterday():
    assert period_range("2026-12-08", "12m") == ("2025-12-08", "2026-12-08", "Last 12 months")
    assert period_range("2026-12-08", "1m")[0] == "2026-11-08"


# ---------------------------------------------------------------- the scenario model (scenario 5)

def baseline() -> Baseline:
    return Baseline(
        metrics={"noShowRate": 0.2, "utilisation": 0.55, "unusedHours": 1000.0, "unservedRequests": 400,
                 "meanWaitMinutes": 7.0},
        assumptions={"reminderCoverage": 0.6, "reviewMinutes": 20, "walkInSlots": 5, "overbooking": False},
        eligible=30000, no_show_reminded=0.15, no_show_unreminded=0.275, late_cancel_rate=0.07,
        available_minutes=1_200_000, occupied_minutes=660_000, mean_attended_minutes=26, mean_booked_minutes=26,
        booking_rate=0.6, reviews_booked=15000, reviews_attended=11000, clinic_days=750, provider_days=3100,
        peak_hours=[(7, 0.25), (17, 0.24)], period_label="12 months to 7 Dec 2026")


def test_baseline_assumptions_reproduce_the_baseline_no_show_rate():
    b = baseline()
    result = run_model(b, b.assumptions)
    assert result["noShowRate"] == pytest.approx(0.15 * 0.6 + 0.275 * 0.4)


def test_more_reminders_mean_fewer_no_shows():
    b = baseline()
    low = run_model(b, {**b.assumptions, "reminderCoverage": 0.6})
    high = run_model(b, {**b.assumptions, "reminderCoverage": 0.95})
    assert high["noShowRate"] < low["noShowRate"]
    assert high["utilisation"] > low["utilisation"]


def test_releasing_walk_in_slots_adds_available_time():
    b = baseline()
    fewer = run_model(b, {**b.assumptions, "walkInSlots": 2})
    assert fewer["unservedRequests"] < b.metrics["unservedRequests"]


def test_overbooking_adds_waiting():
    b = baseline()
    on = run_model(b, {**b.assumptions, "overbooking": True})
    off = run_model(b, b.assumptions)
    assert on["meanWaitMinutes"] > off["meanWaitMinutes"]


def test_describe_assumptions():
    base = {"reminderCoverage": 0.6, "reviewMinutes": 20, "walkInSlots": 5, "overbooking": False}
    assert describe_assumptions(base, base) == "Baseline settings"
    assert describe_assumptions({**base, "reminderCoverage": 0.95, "reviewMinutes": 15, "walkInSlots": 3}, base) == \
        "Reminders 95%, review 15 min, 3 walk-in slots"


# ---------------------------------------------------------------- RBAC (scenario 6, NFR-1)

class Who:
    def __init__(self, role: str, clinic_id: int | None = 1, provider_id: int | None = None) -> None:
        self.role, self.clinic_id, self.provider_id = role, clinic_id, provider_id


@pytest.mark.parametrize("role,permission,expected", [
    (RECEPTION, "analytics:read", False),
    (RECEPTION, "appointment:create", True),
    (CLINIC_MANAGER, "analytics:read", True),
    (CLINIC_MANAGER, "user:manage", False),
    (PROVIDER, "attendance:record", True),
    (PROVIDER, "roster:manage", False),
    (PROVIDER, "appointment:create", False),
    (ADMINISTRATOR, "audit:read", True),
    (ADMINISTRATOR, "settings:manage", True),
    (CLINIC_MANAGER, "settings:manage", False),
])
def test_permission_matrix(role, permission, expected):
    assert may(Who(role), permission) is expected


def test_clinic_scope():
    assert may(Who(RECEPTION, 1), "appointment:update", clinic_id=1)
    assert not may(Who(RECEPTION, 1), "appointment:update", clinic_id=2)
    assert may(Who(ADMINISTRATOR, None), "appointment:update", clinic_id=2)


def test_provider_acts_only_on_own_appointments():
    me = Who(PROVIDER, 1, provider_id=1)
    assert may(me, "attendance:record", clinic_id=1, provider_id=1)
    assert not may(me, "attendance:record", clinic_id=1, provider_id=3)


# ---------------------------------------------------------------- seeded randomness

def test_random_stream_matches_the_web_interface():
    """Same seed, same numbers as frontend/src/lib/mock/rng.ts (values taken from Node)."""
    rng = make_rng((20261026 ^ hash_string("live:2026-12-08")) & 0xFFFFFFFF)
    assert hash_string("live:2026-12-08") == 1874434414
    assert [round(rng(), 12) for _ in range(3)] == [0.635401087580, 0.975927528460, 0.579372044886]
    assert int_between(make_rng(1), 1, 6) in range(1, 7)
    assert gamma2(make_rng(2), 7) > 0
    assert poisson(make_rng(3), 2.6) >= 0


def test_js_round_rounds_half_up():
    assert js_round(2.5) == 3 and js_round(-2.5) == -2 and round(2.5) == 2


def test_week_and_day_helpers():
    assert clock.start_of_week("2026-12-10") == "2026-12-07"
    assert clock.weekday("2026-12-13") == 7
    assert clock.iso(at("2026-12-08", "09:00")) == "2026-12-07T22:00:00.000Z"
    assert clock.parse_iso("2026-12-07T22:00:00.000Z") == at("2026-12-08", "09:00")
    assert clock.parse_iso("2026-12-07T22:00:00") is None, "a time without an offset is ambiguous"
    assert at("2026-12-08", "09:00") - at("2026-12-07", "09:00") == timedelta(days=1)
