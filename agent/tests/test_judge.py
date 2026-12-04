import json

import judge


CALL = {
    "turns": [
        {"user_text": None, "agent_text": "Riverside Dental.", "tools": []},
        {"user_text": "Book me Thursday at 3.", "agent_text": "Done.",
         "tools": [{"name": "book_appointment", "args": {"name": "Alex Kim", "day": "thursday", "time": "15:00"},
                    "output": {"ok": True}, "error": None}]},
    ]
}
RUBRIC = ["Booked Thursday 15:00 for Alex Kim", "Read the details back before booking"]


def fake_llm(reply: str):
    async def ask(messages, **_):
        ask.seen = messages
        return reply
    return ask


async def test_judge_all_criteria_must_pass():
    reply = json.dumps({"criteria": [
        {"id": 1, "pass": True, "reason": "book_appointment called with Thursday 15:00"},
        {"id": 2, "pass": False, "reason": "booked before reading back"},
    ]})
    out = await judge.grade(CALL, RUBRIC, ask=fake_llm(reply))
    assert out["pass"] is False and out["error"] is None
    assert [c["pass"] for c in out["criteria"]] == [True, False]
    assert out["criteria"][1]["text"] == RUBRIC[1]


async def test_judge_sees_tool_calls():
    ask = fake_llm(json.dumps({"criteria": [{"id": 1, "pass": True, "reason": "x"},
                                            {"id": 2, "pass": True, "reason": "y"}]}))
    out = await judge.grade(CALL, RUBRIC, ask=ask)
    assert out["pass"] is True
    assert "book_appointment" in ask.seen[-1]["content"]


async def test_judge_bad_output_is_error():
    out = await judge.grade(CALL, RUBRIC, ask=fake_llm("I think it went fine!"))
    assert out["pass"] is None and out["error"].startswith("judge output")


async def test_judge_missing_criterion_is_error():
    reply = json.dumps({"criteria": [{"id": 1, "pass": True, "reason": "ok"}]})
    out = await judge.grade(CALL, RUBRIC, ask=fake_llm(reply))
    assert out["pass"] is None and "criterion 2" in out["error"]


async def test_judge_reads_fenced_json():
    reply = "```json\n" + json.dumps({"criteria": [{"id": 1, "pass": True, "reason": "a"},
                                                  {"id": 2, "pass": True, "reason": "b"}]}) + "\n```"
    out = await judge.grade(CALL, RUBRIC, ask=fake_llm(reply))
    assert out["pass"] is True
