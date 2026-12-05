import fs from "node:fs";
import path from "node:path";
import type { Call, CallSummary, EvalRun, Skipped } from "../src/lib/types";

// A file that is half-written, hand-edited or from an older recorder is reported, never allowed to take the list down.
function readDir<T>(dir: string, check: (x: any) => boolean): { items: T[]; skipped: Skipped[] } {
  const items: T[] = [];
  const skipped: Skipped[] = [];
  if (!fs.existsSync(dir)) return { items, skipped };
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    try {
      const x = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      if (!check(x)) throw new Error("missing fields this view needs");
      items.push(x as T);
    } catch (e) {
      skipped.push({ file, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { items, skipped };
}

const isCall = (x: any) => typeof x?.id === "string" && Array.isArray(x.turns) && typeof x.outcome === "string";
const isRun = (x: any) => typeof x?.id === "string" && Array.isArray(x.results) && Array.isArray(x.scenarios);

export function summarize(c: Call): CallSummary {
  const replies = c.turns.map((t) => t.stages?.e2e_ms).filter((v): v is number => typeof v === "number");
  return {
    id: c.id,
    version: c.version,
    source: c.source,
    scenario: c.scenario,
    fault: c.fault || null,
    started_at: c.started_at,
    duration_s: c.duration_s,
    outcome: c.outcome,
    turns: c.turns.length,
    slowest_reply_ms: replies.length ? Math.max(...replies) : null,
    replies_ms: replies,
    tool_errors: c.turns.reduce((n, t) => n + t.tools.filter((x) => x.error).length, 0),
    errors: c.errors.length,
  };
}

/** Scenario ids to their titles, from the agent's own scenario file; a missing or broken file means ids are shown instead. */
export function scenarioTitles(file: string): Record<string, string> {
  try {
    const list = JSON.parse(fs.readFileSync(file, "utf8")) as { id: string; title: string }[];
    return Object.fromEntries(list.filter((s) => s?.id && s?.title).map((s) => [s.id, s.title]));
  } catch {
    return {};
  }
}

export function loadCalls(dir: string, scenariosFile?: string): { calls: CallSummary[]; skipped: Skipped[]; scenarios: Record<string, string> } {
  const { items, skipped } = readDir<Call>(dir, isCall);
  const calls = items.map(summarize).sort((a, b) => b.started_at.localeCompare(a.started_at));
  return { calls, skipped, scenarios: scenariosFile ? scenarioTitles(scenariosFile) : {} };
}

export function loadCall(dir: string, id: string): Call | null {
  const file = path.join(dir, `${id}.json`);
  if (!/^[\w-]+$/.test(id) || !fs.existsSync(file)) return null;
  const x = JSON.parse(fs.readFileSync(file, "utf8")); // a broken file throws; the server answers 500 with the reason
  if (!isCall(x)) throw new Error(`${id}.json is missing fields this view needs`);
  return x;
}

export function loadEvals(dir: string): { runs: EvalRun[]; skipped: Skipped[] } {
  const { items, skipped } = readDir<EvalRun>(dir, isRun);
  return { runs: items.sort((a, b) => b.started_at.localeCompare(a.started_at)), skipped };
}
