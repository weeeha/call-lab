"""Agent versions. Evals compare them; the only differences are the prompt and the tools.

v1  the first draft: books and looks up, no rescheduling, no instruction to confirm.
v2  confirms details back before booking, can reschedule, says what it cannot do.
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field

from livekit.agents import Agent, ToolError, function_tool

from clinic import Calendar, ClinicError

GREETING = "Riverside Dental, this is Robin. How can I help you today?"

STYLE = (
    "You are on a phone call, so everything you write is spoken aloud. "
    "Answer in one or two short sentences. Start with a very short first sentence. "
    "No markdown, no lists, no emoji. Say times like 'two p.m.', days like 'Thursday'."
)

FACTS = (
    "Riverside Dental is open Monday to Friday. Appointment times are on the hour: "
    "9, 10 and 11 a.m., and 1, 2, 3 and 4 p.m. Bookings are made by full name. "
    "Use the tools for anything about availability or bookings; never guess a free time."
)

V1 = f"You are Robin, the receptionist at Riverside Dental. {FACTS} {STYLE}"

V2 = (
    f"You are Robin, the receptionist at Riverside Dental. {FACTS} {STYLE} "
    "Before you book, cancel or move an appointment, read the name, day and time back "
    "and wait for the caller to say yes. "
    "If a tool fails, tell the caller plainly that the calendar is not responding and offer "
    "to take their number for a call back; do not pretend it worked. "
    "You cannot give medical advice, prices or insurance answers: say so in one sentence "
    "and offer to book a visit instead."
)


@dataclass
class AgentVersion:
    id: str
    instructions: str
    tool_names: list[str] = field(default_factory=list)


VERSIONS: dict[str, AgentVersion] = {
    "v1": AgentVersion("v1", V1, ["find_slots", "book_appointment", "lookup_booking", "cancel_booking"]),
    "v2": AgentVersion(
        "v2", V2, ["find_slots", "book_appointment", "lookup_booking", "cancel_booking", "reschedule_booking"]
    ),
}
DEFAULT_VERSION = "v2"


def _out(value) -> str:
    return json.dumps(value)


def build_tools(cal: Calendar, names: list[str]) -> list:
    """The clinic tools bound to this call's calendar. Calendar calls run off the event loop."""

    async def run(fn, *args):
        try:
            return await asyncio.to_thread(fn, *args)
        except ClinicError as e:
            raise ToolError(str(e)) from e

    @function_tool
    async def find_slots(day: str) -> str:
        """Free appointment times on a weekday.

        Args:
            day: weekday name, for example "thursday"
        """
        return _out({"day": day, "free": await run(cal.free_slots, day)})

    @function_tool
    async def book_appointment(name: str, day: str, time: str, reason: str) -> str:
        """Book an appointment.

        Args:
            name: the patient's full name
            day: weekday name
            time: time such as "14:00" or "2pm"
            reason: why they are coming, for example "cleaning"
        """
        return _out(await run(cal.book, name, day, time, reason))

    @function_tool
    async def lookup_booking(name: str) -> str:
        """Find a patient's existing appointment by full name.

        Args:
            name: the patient's full name
        """
        return _out(await run(cal.lookup, name) or {"found": False})

    @function_tool
    async def cancel_booking(name: str) -> str:
        """Cancel a patient's appointment.

        Args:
            name: the patient's full name
        """
        return _out(await run(cal.cancel, name))

    @function_tool
    async def reschedule_booking(name: str, day: str, time: str) -> str:
        """Move a patient's existing appointment to a new day and time.

        Args:
            name: the patient's full name
            day: new weekday name
            time: new time such as "14:00" or "2pm"
        """
        return _out(await run(cal.reschedule, name, day, time))

    every = {f.info.name if hasattr(f, "info") else f.__name__: f for f in
             [find_slots, book_appointment, lookup_booking, cancel_booking, reschedule_booking]}
    return [every[n] for n in names]


def build_agent(version_id: str, fault: str = "") -> tuple[Agent, Calendar]:
    v = VERSIONS.get(version_id) or VERSIONS[DEFAULT_VERSION]
    cal = Calendar(fault=fault)
    return Agent(instructions=v.instructions, tools=build_tools(cal, v.tool_names)), cal
