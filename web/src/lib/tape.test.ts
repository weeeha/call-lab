import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { spacedLabels, tapeBlocks, timeAxis } from "./tape";
import type { Call } from "./types";

const read = (id: string): Call =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../data/calls/${id}.json`), "utf8"));

describe("tapeBlocks", () => {
  const call = read("call-20261204-001547-9cc8");
  const tape = tapeBlocks(call);

  test("the caller has one block per turn that had speech, in order, inside the call", () => {
    expect(tape.caller.map((b) => b.turn)).toEqual(call.turns.filter((t) => t.user_start_s != null).map((t) => t.index));
    for (const { span: [a, b] } of tape.caller) {
      expect(b).toBeGreaterThan(a);
      expect(b).toBeLessThanOrEqual(tape.end_s);
    }
  });

  test("agent speaking blocks never overlap each other", () => {
    expect(tape.speaking.length).toBeGreaterThan(0);
    tape.speaking.slice(1).forEach(([a], i) => expect(a).toBeGreaterThanOrEqual(tape.speaking[i][1]));
  });

  test("a record with no state log and no close still gives caller blocks and an end", () => {
    const bare = { ...call, states: undefined, close: null } as unknown as Call;
    const t = tapeBlocks(bare);
    expect(t.speaking).toEqual([]);
    expect(t.caller.length).toBe(tape.caller.length);
    expect(t.end_s).toBeGreaterThanOrEqual(call.duration_s);
  });

  test("the last state runs to the close, not past it", () => {
    const short: Call = { ...call, states: [{ t_s: 1, state: "speaking" }], close: { t_s: 4, reason: "x", error: null } };
    expect(tapeBlocks(short).speaking).toEqual([[1, 4]]);
  });
});

describe("timeAxis", () => {
  test("a 4.25 s reply gets whole seconds up to 5", () => {
    expect(timeAxis(4250, 6)).toEqual({ step_ms: 1000, max_ms: 5000, ticks_ms: [0, 1000, 2000, 3000, 4000, 5000] });
  });
  test("a list whose slowest reply is 8.4 s is labelled every 3 s up to 9", () => {
    expect(timeAxis(8400, 4).ticks_ms).toEqual([0, 3000, 6000, 9000]);
  });
  test("a 26 s reply does not get 26 gridlines", () => {
    expect(timeAxis(26000, 6).ticks_ms).toEqual([0, 5000, 10000, 15000, 20000, 25000, 30000]);
  });
  test("nothing measured still gives an axis", () => {
    expect(timeAxis(0, 6).max_ms).toBe(1000);
  });
});

describe("spacedLabels", () => {
  test("keeps the emphasised label and drops neighbours that would sit on it", () => {
    expect([...spacedLabels([0.1, 0.12, 0.5, 0.52], 3, 0.08)].sort()).toEqual([0, 3]);
  });
  test("with nothing emphasised, takes labels left to right", () => {
    expect([...spacedLabels([0.1, 0.12, 0.5], -1, 0.08)].sort()).toEqual([0, 2]);
  });
});
