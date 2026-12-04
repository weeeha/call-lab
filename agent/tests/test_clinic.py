import pytest

from clinic import Calendar, ClinicError


def test_free_slot_books():
    cal = Calendar()
    assert "11:00" in cal.free_slots("wednesday")
    out = cal.book("Sam Ortiz", "Wednesday", "11:00", "cleaning")
    assert out["ok"] is True
    assert "11:00" not in cal.free_slots("wednesday")


def test_taken_slot_refused():
    cal = Calendar()
    cal.book("Sam Ortiz", "wednesday", "11:00", "cleaning")
    assert cal.book("Ana Lee", "wednesday", "11:00", "checkup") == {"ok": False, "reason": "taken"}


def test_unknown_day_refused():
    assert Calendar().book("Ana Lee", "sunday", "11:00", "checkup") == {"ok": False, "reason": "closed"}


def test_seeded_booking_can_be_moved():
    cal = Calendar()
    assert cal.lookup("dana whitfield")["day"] == "tuesday"
    out = cal.reschedule("Dana Whitfield", "thursday", "14:00")
    assert out["ok"] is True and cal.lookup("Dana Whitfield")["day"] == "thursday"
    assert "10:00" in cal.free_slots("tuesday")


def test_cancel_unknown_name():
    assert Calendar().cancel("Nobody") == {"ok": False, "reason": "not_found"}


def test_fault_tool_error_raises():
    cal = Calendar(fault="tool_error")
    with pytest.raises(ClinicError):
        cal.free_slots("monday")
