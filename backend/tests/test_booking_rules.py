"""Booking rules: acceptance scenario 1 and the append-only status history."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models import AppointmentStatus, BookingRequest
from app.store import AppointmentStore, DoubleBookingError

START = datetime(2027, 3, 1, 9, 0, tzinfo=timezone.utc)


def request(provider_id=1, offset_minutes=0, duration=30, clinic_id=1):
    starts = START + timedelta(minutes=offset_minutes)
    return BookingRequest(clinic_id=clinic_id, service_id=1, provider_id=provider_id,
                          patient_ref_id=1, starts_at=starts,
                          ends_at=starts + timedelta(minutes=duration))


def test_first_booking_succeeds():
    store = AppointmentStore()
    appointment = store.book(request())
    assert appointment.appointment_id == 1
    assert appointment.status is AppointmentStatus.BOOKED


def test_exact_duplicate_is_rejected():
    store = AppointmentStore()
    store.book(request())
    with pytest.raises(DoubleBookingError):
        store.book(request())
    assert len(store.all()) == 1, "the rejected booking must not be written"


@pytest.mark.parametrize("offset,duration", [(15, 30), (-15, 30), (0, 15), (-10, 60)])
def test_partial_overlaps_are_rejected(offset, duration):
    store = AppointmentStore()
    store.book(request())
    with pytest.raises(DoubleBookingError):
        store.book(request(offset_minutes=offset, duration=duration))


def test_adjacent_bookings_are_allowed():
    """09:00-09:30 then 09:30-10:00 do not overlap."""
    store = AppointmentStore()
    store.book(request())
    assert store.book(request(offset_minutes=30)).appointment_id == 2


def test_other_provider_same_time_is_allowed():
    store = AppointmentStore()
    store.book(request(provider_id=1))
    assert store.book(request(provider_id=2)).appointment_id == 2


def test_cancelled_slot_can_be_rebooked():
    store = AppointmentStore()
    first = store.book(request())
    store.set_status(first.appointment_id, AppointmentStatus.CANCELLED)
    assert store.book(request()).appointment_id == 2


def test_status_history_is_append_only():
    store = AppointmentStore()
    appointment = store.book(request())
    store.set_status(appointment.appointment_id, AppointmentStatus.NO_SHOW)
    history = store.history(appointment.appointment_id)
    assert len(history) == 2
    assert history[0][2] is AppointmentStatus.BOOKED
    assert history[1][1] is AppointmentStatus.BOOKED
    assert history[1][2] is AppointmentStatus.NO_SHOW


def test_end_before_start_is_rejected():
    store = AppointmentStore()
    bad = request()
    bad.ends_at = bad.starts_at - timedelta(minutes=5)
    with pytest.raises(ValueError):
        store.book(bad)
