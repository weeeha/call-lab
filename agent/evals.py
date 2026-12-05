"""Eval run: every scenario against every agent version, as real recorded calls, then judged.

    scripts/services.sh start && scripts/services.sh caller
    uv run evals.py                          # all scenarios, v1 and v2
    uv run evals.py --versions v2 --scenarios book-new
    uv run evals.py --repeat 5               # five calls per scenario and version

Each call goes through the room like any other (caller.py), with source "eval"
and the scenario id on the record, so it shows up in the debug view with its
timings. The judge grades the call record afterwards. Results: data/evals/<run-id>.json.

With --repeat N every scenario and version is called N times. The rounds are
interleaved (all cells once, then all cells again), so a run stopped early still
has an even spread, and slow drift on the machine does not land on one cell.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import time
from pathlib import Path

from caller import CALLER_VOICE, CALLS_DIR, ROOT, run_call
from judge import grade
from kokoro_tts import KokoroTTS
from sim_caller import sim_caller

EVALS_DIR = ROOT / "data" / "evals"
SCENARIOS = json.loads((Path(__file__).parent / "scenarios.json").read_text())


async def run(versions: list[str], scenario_ids: list[str] | None, repeat: int = 1) -> Path:
    run_id = f"eval-{time.strftime('%Y%m%d-%H%M%S')}"
    scenarios = [s for s in SCENARIOS if not scenario_ids or s["id"] in scenario_ids]
    voice = KokoroTTS(voice=CALLER_VOICE)
    record = {"id": run_id, "started_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "versions": versions, "repeat": repeat,
              "scenarios": [{k: s[k] for k in ("id", "title", "rubric", "fault")} for s in scenarios],
              "load_avg_start": round(os.getloadavg()[0], 1), "results": []}
    out = EVALS_DIR / f"{run_id}.json"
    EVALS_DIR.mkdir(parents=True, exist_ok=True)

    for k in range(1, repeat + 1):
        for s in scenarios:
            for v in versions:
                print(f"\n== {s['id']} x {v}  (round {k} of {repeat})")
                result = {"scenario": s["id"], "version": v, "run": k, "call_id": None, "pass": None, "criteria": [],
                          "error": None}
                try:
                    call_id = await run_call(sim_caller(s["caller"]), version=v, source="eval", scenario=s["id"],
                                             fault=s.get("fault", ""), voice=voice)
                    result["call_id"] = call_id
                    path = CALLS_DIR / f"{call_id}.json"
                    if not path.exists():
                        result["error"] = "call was not recorded"
                    else:
                        result.update(await grade(json.loads(path.read_text()), s["rubric"]))
                except Exception as e:
                    result["error"] = f"{type(e).__name__}: {e}"
                verdict = "ERROR" if result["pass"] is None else ("PASS" if result["pass"] else "FAIL")
                print(f"   {verdict}  " + "; ".join(("+" if c["pass"] else "-") + c["reason"] for c in result["criteria"])
                      + (f" {result['error']}" if result["error"] else ""))
                record["results"].append(result)
                out.write_text(json.dumps(record, indent=2) + "\n")  # partial results survive a crash

    record["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    out.write_text(json.dumps(record, indent=2) + "\n")
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--versions", nargs="+", default=["v1", "v2"])
    ap.add_argument("--scenarios", nargs="*")
    ap.add_argument("--repeat", type=int, default=1, help="calls per scenario and version")
    a = ap.parse_args()
    out = asyncio.run(run(a.versions, a.scenarios, max(1, a.repeat)))
    data = json.loads(out.read_text())
    for v in a.versions:
        rs = [r for r in data["results"] if r["version"] == v]
        print(f"{v}: {sum(1 for r in rs if r['pass'])} of {len(rs)} passed")
        for sc in data["scenarios"]:
            cell = [r for r in rs if r["scenario"] == sc["id"]]
            errors = sum(1 for r in cell if r["pass"] is None)
            print(f"   {sc['id']}: {sum(1 for r in cell if r['pass'])} of {len(cell)}"
                  + (f" ({errors} errors)" if errors else ""))
    print(f"written {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
