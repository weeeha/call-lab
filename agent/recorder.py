"""Turns one AgentSession's events into a call record, written as data/calls/<id>.json.

Every stage number is LiveKit Agents' own measurement, read from the per-message
`metrics` it attaches to each ChatMessage (1.9) and from `metrics_collected`:

    eou_ms       end_of_turn_delay        end of user speech -> turn decided (VAD + endpointing wait)
    stt_ms       transcription_delay      end of user speech -> final transcript (overlaps eou)
    hook_ms      on_user_turn_completed_delay
    llm_ttft_ms  llm_node_ttft            LLM request -> first token (last generation of the turn)
    llm_ttfs_ms  llm_node_ttfs            LLM request -> first whole sentence handed to TTS
    tts_ttfb_ms  tts_node_ttfb            first sentence in -> first audio out
    e2e_ms       e2e_latency              end of user speech -> agent starts speaking

A stage that was never reached (interrupted, error, no reply) is None, never 0.
Turns are cut at each user message; tools, LLM requests and errors belong to the
last turn that started before them.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any


def _ms(v: float | None) -> int | None:
    return None if v is None else int(round(v * 1000))


def _json_or_text(s: str) -> Any:
    try:
        return json.loads(s)
    except (TypeError, ValueError):
        return s


_ERROR_SOURCES = {"llm_error": "llm", "stt_error": "stt", "tts_error": "tts", "realtime_model_error": "realtime"}


class CallRecorder:
    def __init__(self, call_id: str, *, version: str, source: str, fault: str = "",
                 scenario: str | None = None, started_at: float | None = None, room: str | None = None) -> None:
        self.id = call_id
        self.version = version
        self.source = source
        self.fault = fault or None
        self.scenario = scenario
        self.room = room
        self.t0 = started_at if started_at is not None else time.time()
        self.messages: list[Any] = []
        self.tool_runs: list[dict] = []
        self.llm_runs: list[dict] = []
        self.errors: list[dict] = []
        self.states: list[dict] = []
        self.close: dict | None = None

    # ---------------------------------------------------------------- inputs

    def attach(self, session) -> None:
        session.on("conversation_item_added", lambda ev: self.on_item(ev.item))
        session.on("metrics_collected", lambda ev: self.on_metrics(ev.metrics))
        session.on("function_tools_executed", self.on_tools)
        session.on("error", self.on_error)
        session.on("close", self.on_close)
        session.on("agent_state_changed", self.on_state)

    def on_item(self, item) -> None:
        if getattr(item, "type", None) == "message" and item.role in ("user", "assistant"):
            self.messages.append(item)

    def on_metrics(self, m) -> None:
        if getattr(m, "type", None) == "llm_metrics":
            self.llm_runs.append({
                "at": m.timestamp - m.duration, "ttft_ms": _ms(m.ttft), "duration_ms": _ms(m.duration),
                "prompt_tokens": m.prompt_tokens, "completion_tokens": m.completion_tokens,
                "cancelled": bool(getattr(m, "cancelled", False)),
            })

    def on_tools(self, ev) -> None:
        outputs = {o.call_id: o for o in ev.function_call_outputs if o is not None}
        for c in ev.function_calls:
            o = outputs.get(c.call_id)
            end = o.created_at if o else ev.created_at
            self.tool_runs.append({
                "at": c.created_at, "name": c.name, "args": _json_or_text(c.arguments),
                "output": None if (o is None or o.is_error) else _json_or_text(o.output),
                "error": (o.output if o else "no output") if (o is None or o.is_error) else None,
                "ms": _ms(end - c.created_at),
            })

    def on_error(self, ev) -> None:
        err = ev.error
        inner = getattr(err, "error", err)
        source = _ERROR_SOURCES.get(getattr(err, "type", ""), type(err).__name__)
        self.errors.append({
            "at": getattr(err, "timestamp", None) or ev.created_at, "source": source,
            "message": f"{type(inner).__name__}: {inner}",
            "recoverable": bool(getattr(err, "recoverable", False)),
        })

    def on_state(self, ev) -> None:
        self.states.append({"t_s": round(ev.created_at - self.t0, 3), "state": ev.new_state})

    def on_close(self, ev) -> None:
        reason = getattr(ev.reason, "value", str(ev.reason))
        self.close = {"t_s": round(ev.created_at - self.t0, 3), "reason": reason,
                      "error": None if ev.error is None else str(getattr(ev.error, "error", ev.error))}

    # ---------------------------------------------------------------- output

    def _rel(self, t: float | None) -> float | None:
        return None if t is None else round(t - self.t0, 3)

    def _turns(self) -> list[dict]:
        def when(m) -> float:
            return m.metrics.get("started_speaking_at") or m.created_at

        turns: list[dict] = []
        for m in sorted(self.messages, key=when):
            mm = m.metrics or {}
            if m.role == "user" or not turns:
                user = m if m.role == "user" else None
                um = (user.metrics or {}) if user else {}
                turns.append({
                    "_start": when(m) if user else self.t0,
                    "_assistant": [],
                    "index": len(turns),
                    "user_text": user.text_content if user else None,
                    "user_start_s": self._rel(um.get("started_speaking_at")),
                    "user_end_s": self._rel(um.get("stopped_speaking_at")),
                    "_um": um,
                })
                if user:
                    continue
            turns[-1]["_assistant"].append((m, mm))

        for t in turns:
            um, assistant = t.pop("_um"), t.pop("_assistant")
            # stages come from the reply that carries e2e_latency (the one that started speaking first)
            spoken = next((mm for _, mm in assistant if "e2e_latency" in mm), None)
            first = spoken or (assistant[0][1] if assistant else {})
            t["agent_text"] = " ".join(m.text_content or "" for m, _ in assistant).strip() or None
            t["interrupted"] = any(m.interrupted for m, _ in assistant)
            t["agent_start_s"] = self._rel(min((mm["started_speaking_at"] for _, mm in assistant
                                                if mm.get("started_speaking_at")), default=None))
            t["agent_end_s"] = self._rel(max((mm["stopped_speaking_at"] for _, mm in assistant
                                              if mm.get("stopped_speaking_at")), default=None))
            t["stages"] = {
                "eou_ms": _ms(um.get("end_of_turn_delay")),
                "stt_ms": _ms(um.get("transcription_delay")),
                "hook_ms": _ms(um.get("on_user_turn_completed_delay")),
                "llm_ttft_ms": _ms(first.get("llm_node_ttft")),
                "llm_ttfs_ms": _ms(first.get("llm_node_ttfs")),
                "tts_ttfb_ms": _ms(first.get("tts_node_ttfb")),
                "e2e_ms": _ms(first.get("e2e_latency")),
            }
            t["llm"], t["tools"], t["errors"] = [], [], []

        def owner(at: float) -> dict | None:
            mine = [t for t in turns if t["_start"] <= at + 1e-6]
            return mine[-1] if mine else (turns[0] if turns else None)

        for r in self.llm_runs:
            if (t := owner(r["at"])) is not None:
                t["llm"].append({"start_s": self._rel(r["at"]), **{k: v for k, v in r.items() if k != "at"}})
        for r in self.tool_runs:
            if (t := owner(r["at"])) is not None:
                t["tools"].append({"name": r["name"], "args": r["args"], "output": r["output"],
                                   "error": r["error"], "start_s": self._rel(r["at"]), "ms": r["ms"]})
        for e in self.errors:
            t = owner(e["at"])
            e["turn"] = t["index"] if t else None
            if t is not None:
                t["errors"].append({"source": e["source"], "message": e["message"]})
        for t in turns:
            t.pop("_start")
        return turns

    def finalize(self, now: float | None = None) -> dict:
        now = now if now is not None else time.time()
        turns = self._turns()
        errors = [{"t_s": self._rel(e["at"]), "source": e["source"], "message": e["message"],
                   "recoverable": e["recoverable"], "turn": e["turn"]} for e in self.errors]
        tool_errors = any(tool["error"] for t in turns for tool in t["tools"])
        if not any(t["user_text"] for t in turns):
            outcome = "abandoned"
        elif any(not e["recoverable"] for e in errors) or (self.close and self.close["error"]):
            outcome = "failed"
        elif errors or tool_errors:
            outcome = "degraded"
        else:
            outcome = "completed"
        return {
            "id": self.id, "room": self.room, "version": self.version, "source": self.source,
            "scenario": self.scenario, "fault": self.fault,
            "started_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(self.t0)),
            "duration_s": round(now - self.t0, 2), "outcome": outcome,
            "load_avg": round(os.getloadavg()[0], 1),
            "turns": turns, "errors": errors, "states": self.states, "close": self.close,
        }

    def write(self, directory: Path, now: float | None = None) -> Path:
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{self.id}.json"
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self.finalize(now), indent=2) + "\n")
        tmp.replace(path)
        return path
