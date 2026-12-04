"""Riverside Dental: a fictional clinic's calendar, in memory, fresh for every call.

The agent's tools call this. `fault` makes the calendar misbehave on purpose so a
failed call can be produced through the real code path; a call made with a fault
says so in its record.

    ""             normal
    "tool_error"   every calendar call raises ClinicError ("calendar unavailable")
    "tool_timeout" every calendar call raises ClinicError after TIMEOUT_S, as a slow backend would
"""

from __future__ import annotations

import time

DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday")
HOURS = ("09:00", "10:00", "11:00", "13:00", "14:00", "15:00", "16:00")
TIMEOUT_S = 6.0

# Taken before any call starts: makes "that slot is taken" a real case, and gives
# the reschedule scenario a booking to move.
SEED = {
    "dana whitfield": {"name": "Dana Whitfield", "day": "tuesday", "time": "10:00", "reason": "cleaning"},
    "marco reyes": {"name": "Marco Reyes", "day": "wednesday", "time": "09:00", "reason": "filling"},
    "priya natarajan": {"name": "Priya Natarajan", "day": "monday", "time": "13:00", "reason": "checkup"},
}


class ClinicError(Exception):
    pass


def _key(name: str) -> str:
    return " ".join(name.lower().split())


def _hour(t: str) -> str:
    """'2pm', '14:00', '2:00 PM' -> '14:00'."""
    s = t.strip().lower().replace(".", "")
    pm = s.endswith("pm")
    s = s.removesuffix("am").removesuffix("pm").strip()
    h, _, m = s.partition(":")
    hour = int(h)
    if pm and hour < 12:
        hour += 12
    return f"{hour:02d}:{int(m or 0):02d}"


class Calendar:
    def __init__(self, fault: str = "") -> None:
        self.fault = fault
        self.bookings: dict[str, dict] = {k: dict(v) for k, v in SEED.items()}

    def _check(self) -> None:
        if self.fault == "tool_error":
            raise ClinicError("calendar unavailable (seeded fault: tool_error)")
        if self.fault == "tool_timeout":
            time.sleep(TIMEOUT_S)
            raise ClinicError(f"calendar timed out after {TIMEOUT_S:.0f} s (seeded fault: tool_timeout)")

    def _taken(self, day: str) -> set[str]:
        return {b["time"] for b in self.bookings.values() if b["day"] == day}

    def free_slots(self, day: str) -> list[str]:
        self._check()
        day = day.strip().lower()
        if day not in DAYS:
            return []
        return [h for h in HOURS if h not in self._taken(day)]

    def book(self, name: str, day: str, time_: str, reason: str) -> dict:
        self._check()
        day = day.strip().lower()
        if day not in DAYS:
            return {"ok": False, "reason": "closed"}
        try:
            hour = _hour(time_)
        except ValueError:
            return {"ok": False, "reason": "bad_time"}
        if hour not in HOURS:
            return {"ok": False, "reason": "outside_hours"}
        if hour in self._taken(day):
            return {"ok": False, "reason": "taken"}
        self.bookings[_key(name)] = {"name": name, "day": day, "time": hour, "reason": reason}
        return {"ok": True, "name": name, "day": day, "time": hour}

    def lookup(self, name: str) -> dict | None:
        self._check()
        b = self.bookings.get(_key(name))
        return dict(b) if b else None

    def cancel(self, name: str) -> dict:
        self._check()
        if self.bookings.pop(_key(name), None) is None:
            return {"ok": False, "reason": "not_found"}
        return {"ok": True}

    def reschedule(self, name: str, day: str, time_: str) -> dict:
        self._check()
        old = self.bookings.get(_key(name))
        if old is None:
            return {"ok": False, "reason": "not_found"}
        del self.bookings[_key(name)]
        out = self.book(old["name"], day, time_, old["reason"])
        if not out["ok"]:
            self.bookings[_key(name)] = old
        return out
