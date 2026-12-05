import { describe, expect, test } from "vitest";
import { cellResults, cellSummary, criterionSummary, firstMiss, markKind } from "./evals";
import type { EvalResult } from "./types";

const r = (run: number, pass: boolean | null, crit: boolean[], scenario = "book-new", version = "v1"): EvalResult => ({
  scenario, version, run, call_id: `call-${scenario}-${version}-${run}`, pass, error: pass === null ? "judge reply was not JSON" : null,
  criteria: crit.map((p, i) => ({ text: `c${i}`, pass: p, reason: `run ${run} c${i} ${p ? "ok" : "missed"}` })),
});

const RESULTS: EvalResult[] = [
  r(2, false, [true, false]),
  r(1, true, [true, true]),
  r(3, null, []),
  r(1, true, [true, true], "move", "v1"),
  r(1, false, [true, false], "book-new", "v2"),
];

describe("eval cells with repeated calls", () => {
  test("a cell holds only its scenario and version, in run order", () => {
    expect(cellResults(RESULTS, "book-new", "v1").map((x) => x.run)).toEqual([1, 2, 3]);
  });

  test("a judge error is counted apart, never as a pass or a fail", () => {
    expect(cellSummary(cellResults(RESULTS, "book-new", "v1"))).toEqual({ calls: 3, passed: 1, failed: 1, errors: 1 });
  });

  test("a criterion counts only the calls the judge graded, and shows the first miss", () => {
    const s = criterionSummary(cellResults(RESULTS, "book-new", "v1"), 1);
    expect(s.graded).toBe(2);
    expect(s.passed).toBe(1);
    expect(s.example?.run).toBe(2);
    expect(s.example?.reason).toBe("run 2 c1 missed");
  });

  test("when every graded call passes a criterion, the example is the first run", () => {
    const s = criterionSummary(cellResults(RESULTS, "book-new", "v1"), 0);
    expect([s.passed, s.graded, s.example?.run]).toEqual([2, 2, 1]);
  });

  test("an older run file without run numbers still sorts and counts", () => {
    const old = [{ ...r(1, true, [true]), run: undefined }];
    expect(cellSummary(cellResults(old, "book-new", "v1")).calls).toBe(1);
  });

  test("the first miss of a criterion is looked for version by version, in run order", () => {
    expect(firstMiss(RESULTS, "book-new", ["v1", "v2"], 1)).toMatchObject({ version: "v1", run: 2, reason: "run 2 c1 missed" });
    expect(firstMiss(RESULTS, "book-new", ["v2", "v1"], 1)).toMatchObject({ version: "v2", run: 1 });
    expect(firstMiss(RESULTS, "book-new", ["v1", "v2"], 0)).toBeUndefined();
  });

  test("a call the judge did not grade is marked as an error, not a pass or a fail", () => {
    expect([markKind(true), markKind(false), markKind(null), markKind(undefined)]).toEqual(["pass", "fail", "error", "error"]);
  });
});
