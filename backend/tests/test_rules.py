"""Business rules that need no database: scheduling, the no-show rate, RBAC."""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app import clock
from app.kpi import no_show_rate, period_range
from app.rbac import ADMINISTRATOR, CLINIC_MANAGER, PROVIDER, RECEPTION, may
from app.reference import Booking
from app.scheduling import (
    find_overlap, free_intervals, merge_intervals, rostered_minutes, service_minutes, slot_count, slot_problem, slots_for,
)
from app.seed.generate import reference
from app.seed.rng import gamma2, hash_string, int_between, make_rng, poisson
from app.util import js_round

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


# ---------------------------------------------------------------- the no-show rate on the dashboard

def test_no_show_rate_leaves_out_cancellations_made_with_notice():
    assert no_show_rate({"attended": 2, "no_show": 1, "late_cancelled": 1, "cancelled": 1}) == pytest.approx(1 / 4)
    assert no_show_rate({"cancelled": 3}) == 0
    assert no_show_rate({}) == 0


def test_period_is_twelve_months_and_ends_yesterday():
    assert period_range("2026-12-08") == ("2025-12-08", "2026-12-08")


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
