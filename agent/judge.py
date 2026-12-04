"""LLM judge: grades one recorded call against a rubric, criterion by criterion.

The judge reads the whole call as recorded (what the caller said, what the agent
said, and every tool call with its arguments and result), so "the agent said it
booked" and "the agent booked" can be told apart. It runs on ArtPC's Gemma at
temperature 0, after the call has ended. A reply that is not the JSON asked for,
or that skips a criterion, is an error, never a pass.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Awaitable, Callable

import httpx

JUDGE_URL = os.getenv("JUDGE_URL", os.getenv("LLM_URL", "http://192.168.100.2:8080/v1"))
Ask = Callable[..., Awaitable[str]]

SYSTEM = (
    "You grade phone calls between a dental clinic's AI receptionist and a caller. "
    "You get the call transcript with every tool call the agent made, and a numbered rubric. "
    "Judge each criterion only on the evidence in the call. Tool calls are ground truth for what "
    "the agent actually did; the agent's words are only what it claimed. "
    'Answer with JSON only: {"criteria": [{"id": 1, "pass": true, "reason": "one sentence citing the evidence"}, ...]} '
    "with one entry per criterion, in order."
)


def render_call(call: dict) -> str:
    lines = []
    for t in call["turns"]:
        if t.get("user_text"):
            lines.append(f"CALLER: {t['user_text']}")
        for tool in t.get("tools", []):
            result = f"ERROR {tool['error']}" if tool.get("error") else json.dumps(tool.get("output"))
            lines.append(f"  [tool {tool['name']}({json.dumps(tool.get('args'))}) -> {result}]")
        if t.get("agent_text"):
            lines.append(f"AGENT: {t['agent_text']}" + (" (interrupted)" if t.get("interrupted") else ""))
    return "\n".join(lines)


async def ask_gemma(messages: list[dict], *, temperature: float = 0.0, url: str = JUDGE_URL) -> str:
    async with httpx.AsyncClient(timeout=120) as http:
        r = await http.post(f"{url}/chat/completions", json={
            "model": "judge", "messages": messages, "temperature": temperature, "max_tokens": 800})
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"] or ""


def _parse(text: str) -> dict:
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise ValueError("judge output has no JSON object")
    return json.loads(m.group(0))


async def grade(call: dict, rubric: list[str], *, ask: Ask = ask_gemma) -> dict:
    numbered = "\n".join(f"{i}. {c}" for i, c in enumerate(rubric, 1))
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": f"CALL\n{render_call(call)}\n\nRUBRIC\n{numbered}"},
    ]
    try:
        raw = await ask(messages)
    except Exception as e:  # the judge being down is an error result, not a crash of the run
        return {"pass": None, "criteria": [], "error": f"judge unreachable: {type(e).__name__}: {e}"}
    try:
        got = {int(c["id"]): c for c in _parse(raw)["criteria"]}
        criteria = []
        for i, text in enumerate(rubric, 1):
            if i not in got or not isinstance(got[i].get("pass"), bool):
                raise ValueError(f"criterion {i} missing or not true/false")
            criteria.append({"text": text, "pass": got[i]["pass"], "reason": str(got[i].get("reason", ""))})
    except (ValueError, KeyError, TypeError) as e:
        return {"pass": None, "criteria": [], "error": f"judge output unusable: {e}", "raw": raw[:500]}
    return {"pass": all(c["pass"] for c in criteria), "criteria": criteria, "error": None}
