// An eval cell is one scenario by one agent version. With `evals.py --repeat N` a cell holds N calls.
import type { EvalResult } from "./types";

export function cellResults(results: EvalResult[], scenario: string, version: string): EvalResult[] {
  return results
    .filter((r) => r.scenario === scenario && r.version === version)
    .sort((a, b) => (a.run ?? 1) - (b.run ?? 1));
}

// A judge that could not answer is an error: it is neither a pass nor a fail.
export function cellSummary(cell: EvalResult[]) {
  return {
    calls: cell.length,
    passed: cell.filter((r) => r.pass === true).length,
    failed: cell.filter((r) => r.pass === false).length,
    errors: cell.filter((r) => r.pass === null).length,
  };
}

export interface CriterionExample { run: number; reason: string; callId: string | null }

// For one rubric criterion: how many graded calls passed it, and one reason to read.
// The example is the first miss, because that is what someone debugging needs; if nothing missed, the first run.
export function criterionSummary(cell: EvalResult[], index: number) {
  const graded = cell.filter((r) => r.criteria[index]);
  const passed = graded.filter((r) => r.criteria[index].pass).length;
  const pick = graded.find((r) => !r.criteria[index].pass) ?? graded[0];
  const example: CriterionExample | undefined = pick
    ? { run: pick.run ?? 1, reason: pick.criteria[index].reason, callId: pick.call_id }
    : undefined;
  return { graded: graded.length, passed, example };
}

export interface Miss extends CriterionExample { version: string }

/** The first call that missed a criterion, looking through the versions in the run's own order. */
export function firstMiss(results: EvalResult[], scenario: string, versions: string[], index: number): Miss | undefined {
  for (const version of versions) {
    const hit = cellResults(results, scenario, version).find((r) => r.criteria[index] && !r.criteria[index].pass);
    if (hit) return { version, run: hit.run ?? 1, reason: hit.criteria[index].reason, callId: hit.call_id };
  }
  return undefined;
}

export type MarkKind = "pass" | "fail" | "error";
export const markKind = (pass: boolean | null | undefined): MarkKind => (pass === true ? "pass" : pass === false ? "fail" : "error");
