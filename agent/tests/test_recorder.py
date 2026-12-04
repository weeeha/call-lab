"""The recorder against stand-in events shaped like LiveKit Agents 1.9's.

Real calls exercise the LiveKit wiring; these pin how a call record is assembled.
"""

import json
from types import SimpleNamespace as NS

from recorder import CallRecorder

T0 = 1_000.0


def msg(role, text, *, created, interrupted=False, **metrics):
    return NS(type="message", role=role, text_content=text, interrupted=interrupted,
              created_at=created, metrics=metrics)


def llm_metrics(ts, ttft, duration, speech_id="s1"):
    return NS(type="llm_metrics", timestamp=ts, ttft=ttft, duration=duration, prompt_tokens=400,
              completion_tokens=20, speech_id=speech_id, request_id="r", cancelled=False)


def make(**kw):
    rec = CallRecorder("call-1", version="v2", source="harness", fault="", started_at=T0, **kw)
    return rec


def greet_and_one_turn(rec):
    rec.on_item(msg("assistant", "Riverside Dental.", created=T0 + 2.0,
                    started_speaking_at=T0 + 0.5, stopped_speaking_at=T0 + 2.0, tts_node_ttfb=0.3))
    rec.on_item(msg("user", "Any time Thursday?", created=T0 + 6.2,
                    started_speaking_at=T0 + 4.0, stopped_speaking_at=T0 + 5.5,
                    end_of_turn_delay=0.62, transcription_delay=0.41, on_user_turn_completed_delay=0.001))
    rec.on_metrics(llm_metrics(T0 + 7.0, ttft=0.38, duration=0.9))
    rec.on_item(msg("assistant", "Yes, two p.m. is free.", created=T0 + 9.0,
                    started_speaking_at=T0 + 7.3, stopped_speaking_at=T0 + 9.0,
                    llm_node_ttft=0.38, llm_node_ttfs=0.55, tts_node_ttfb=0.29, e2e_latency=1.8))


def test_turns_and_stages():
    rec = make()
    greet_and_one_turn(rec)
    rec.on_close(NS(error=None, reason=NS(value="participant_disconnected"), created_at=T0 + 10))
    call = rec.finalize(now=T0 + 10)
    assert call["outcome"] == "completed"
    assert [t["user_text"] for t in call["turns"]] == [None, "Any time Thursday?"]
    t1 = call["turns"][1]
    assert t1["stages"] == {"eou_ms": 620, "stt_ms": 410, "hook_ms": 1, "llm_ttft_ms": 380,
                            "llm_ttfs_ms": 550, "tts_ttfb_ms": 290, "e2e_ms": 1800}
    assert t1["user_end_s"] == 5.5 and t1["agent_start_s"] == 7.3
    assert t1["llm"][0]["ttft_ms"] == 380 and t1["llm"][0]["start_s"] == 6.1
    assert call["duration_s"] == 10.0


def test_turn_missing_stages_are_null():
    rec = make()
    rec.on_item(msg("user", "Hello?", created=T0 + 2.0, started_speaking_at=T0 + 1.0,
                    stopped_speaking_at=T0 + 1.6, end_of_turn_delay=0.5, transcription_delay=0.3))
    call = rec.finalize(now=T0 + 3)
    stages = call["turns"][0]["stages"]
    assert stages["eou_ms"] == 500
    assert stages["llm_ttft_ms"] is None and stages["tts_ttfb_ms"] is None and stages["e2e_ms"] is None
    assert call["turns"][0]["agent_start_s"] is None


def test_tools_land_in_their_turn():
    rec = make()
    greet_and_one_turn(rec)
    call_ = NS(name="find_slots", arguments='{"day": "thursday"}', call_id="c1", created_at=T0 + 6.6)
    out = NS(name="find_slots", call_id="c1", output='{"free": ["14:00"]}', is_error=False, created_at=T0 + 6.7)
    rec.on_tools(NS(function_calls=[call_], function_call_outputs=[out], created_at=T0 + 6.7))
    tools = rec.finalize(now=T0 + 10)["turns"][1]["tools"]
    assert tools == [{"name": "find_slots", "args": {"day": "thursday"}, "output": {"free": ["14:00"]},
                      "error": None, "start_s": 6.6, "ms": 100}]


def test_tool_error_marks_degraded():
    rec = make()
    greet_and_one_turn(rec)
    c = NS(name="find_slots", arguments="{}", call_id="c1", created_at=T0 + 6.6)
    o = NS(name="find_slots", call_id="c1", output="calendar unavailable", is_error=True, created_at=T0 + 6.7)
    rec.on_tools(NS(function_calls=[c], function_call_outputs=[o], created_at=T0 + 6.7))
    call = rec.finalize(now=T0 + 10)
    assert call["outcome"] == "degraded"
    assert call["turns"][1]["tools"][0]["error"] == "calendar unavailable"


def test_recorder_llm_error_marks_failed():
    rec = make()
    greet_and_one_turn(rec)
    rec.on_item(msg("user", "Book it.", created=T0 + 12.0, started_speaking_at=T0 + 10.5,
                    stopped_speaking_at=T0 + 11.2, end_of_turn_delay=0.6, transcription_delay=0.4))
    err = NS(type="llm_error", recoverable=False, error=ConnectionError("Connection refused"),
             label="livekit.plugins.openai.llm.LLM", timestamp=T0 + 15.0)
    rec.on_error(NS(error=err, source=None, created_at=T0 + 15.0))
    call = rec.finalize(now=T0 + 16)
    assert call["outcome"] == "failed"
    assert call["errors"][0] == {"t_s": 15.0, "source": "llm", "message": "ConnectionError: Connection refused",
                                 "recoverable": False, "turn": 2}
    assert call["turns"][2]["errors"][0]["source"] == "llm"


def test_recorder_empty_call(tmp_path):
    rec = make()
    call = rec.finalize(now=T0 + 4)
    assert call["outcome"] == "abandoned" and call["turns"] == []
    path = rec.write(tmp_path)
    assert json.loads(path.read_text())["id"] == "call-1"
