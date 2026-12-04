import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { turnSegments } from "./stages";
import { loadCalls } from "../../server/data";
import type { Turn } from "./types";

// Turn 1 of data/calls/call-20261204-001547-9cc8.json (v2, seeded tool_error), copied as recorded.
const TOOL_TURN: Turn = {
  index: 1, user_text: "Hi, I'd like to book a cleaning on Thursday.", user_start_s: 7.192, user_end_s: 11.13,
  agent_text: "I am sorry. The calendar is not responding.", interrupted: false, agent_start_s: 13.434, agent_end_s: 18.544,
  stages: { eou_ms: 1084, stt_ms: 1083, hook_ms: 0, llm_ttft_ms: 122, llm_ttfs_ms: 167, tts_ttfb_ms: 301, e2e_ms: 2304 },
  llm: [
    { start_s: 12.216, ttft_ms: 742, duration_ms: 745, prompt_tokens: 696, completion_tokens: 16, cancelled: false },
    { start_s: 12.965, ttft_ms: 122, duration_ms: 316, prompt_tokens: 730, completion_tokens: 25, cancelled: false },
  ],
  tools: [{ name: "find_slots", args: { day: "thursday" }, output: null, error: "calendar unavailable", start_s: 12.958, ms: 4 }],
  errors: [],
};

describe("turnSegments", () => {
  test("lays out end of turn, the tool round, the tool, the answer round and speech on one clock", () => {
    const w = turnSegments(TOOL_TURN)!;
    expect(w.segments.map((s) => s.kind)).toEqual(["eot", "llm", "tool", "llm", "tts"]);
    expect(w.segments[0]).toMatchObject({ start_ms: 0, ms: 1084 });
    expect(w.segments[1]).toMatchObject({ start_ms: 1086, ms: 745, label: "LLM, tool round" });
    expect(w.segments[2]).toMatchObject({ failed: true, ms: 4 });
    expect(w.segments[3]).toMatchObject({ start_ms: 1835, ms: 167, label: "LLM to first sentence" });
    expect(w.segments[4]).toMatchObject({ start_ms: 2003, ms: 301 });
    expect(w.total_ms).toBe(2304);
    expect(w.missing).toEqual([]);
  });

  test("a stage that was not measured is missing, never drawn as zero", () => {
    const t: Turn = { ...TOOL_TURN, llm: [], tools: [], agent_start_s: null,
      stages: { ...TOOL_TURN.stages, eou_ms: null, tts_ttfb_ms: null, e2e_ms: null } };
    const w = turnSegments(t)!;
    expect(w.segments).toEqual([]);
    expect(w.missing).toEqual(["end of turn", "LLM", "speech"]);
    expect(w.total_ms).toBeNull();
  });

  test("the greeting has no caller turn to measure from", () => {
    expect(turnSegments({ ...TOOL_TURN, user_text: null, user_end_s: null })).toBeNull();
  });
});

describe("loadCalls", () => {
  test("skips a malformed file and still lists the good ones", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calls-"));
    const good = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../data/calls/call-20261204-001547-9cc8.json"), "utf8"));
    fs.writeFileSync(path.join(dir, "good.json"), JSON.stringify(good));
    fs.writeFileSync(path.join(dir, "half.json"), '{"id": "call-x", "turns": [');
    const { calls, skipped } = loadCalls(dir);
    expect(calls.map((c) => c.id)).toEqual(["call-20261204-001547-9cc8"]);
    expect(calls[0]).toMatchObject({ tool_errors: 1, slowest_reply_ms: 2304 });
    expect(skipped.map((s) => s.file)).toEqual(["half.json"]);
  });
});
