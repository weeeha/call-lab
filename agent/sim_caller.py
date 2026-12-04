"""The simulated caller: a model playing a person with a goal, one line at a time.

It runs on the small Gemma on this Mac (scripts/services.sh caller, :8893), not on
ArtPC, so it never evicts the agent's cached prompt from ArtPC's single slot
between turns. Its lines are spoken into the room by caller.py, so the agent
hears them through the same audio path as a person.
"""

from __future__ import annotations

import os
import re

from judge import ask_gemma

CALLER_URL = os.getenv("CALLER_URL", "http://127.0.0.1:8893/v1")
END = "[END]"

SYSTEM = (
    "You are role-playing a person phoning Riverside Dental. You are the caller, not the receptionist. "
    "{persona} "
    "Speak the way people talk on the phone: one or two short sentences, no lists, no stage directions. "
    "Answer the receptionist's questions with the facts above; make up nothing that matters. "
    "When your goal is done, or clearly cannot be done today, say a short goodbye and put " + END +
    " at the very end of that line."
)


def as_messages(persona: str, transcript: list[dict]) -> list[dict]:
    """The conversation from the caller's side: the agent is the 'user' the caller answers."""
    msgs = [{"role": "system", "content": SYSTEM.format(persona=persona)}]
    for t in transcript:
        msgs.append({"role": "user" if t["role"] == "agent" else "assistant", "content": t["text"]})
    if msgs[-1]["role"] != "user":
        msgs.append({"role": "user", "content": "(silence)"})
    return msgs


def sim_caller(persona: str, *, max_lines: int = 8):
    """A next_line function for caller.run_call."""
    state = {"lines": 0, "ended": False}

    async def next_line(transcript: list[dict]) -> str | None:
        if state["ended"] or state["lines"] >= max_lines:
            return None
        raw = await ask_gemma(as_messages(persona, transcript), temperature=0.4, url=CALLER_URL)
        text = re.sub(r"\s+", " ", raw.replace("*", "")).strip()
        if END in text:
            state["ended"] = True
            text = text.replace(END, "").strip()
        state["lines"] += 1
        return text or None

    return next_line
