// The whole call on one clock: who had the floor, and where each reply's wait sits.
import type { Call } from "./types";

export type Span = [start_s: number, end_s: number];

export interface Tape {
  end_s: number;
  caller: { turn: number; span: Span }[];
  speaking: Span[];
  thinking: Span[];
}

/**
 * Caller blocks come from each turn's own start and end. Agent blocks come from the session's
 * state changes: a state lasts until the next one, and the last one until the call closed.
 */
export function tapeBlocks(call: Call): Tape {
  const states = call.states ?? [];
  const last = Math.max(call.duration_s, call.close?.t_s ?? 0, ...states.map((s) => s.t_s),
    ...call.turns.map((t) => t.agent_end_s ?? t.user_end_s ?? 0));
  const of = (name: string): Span[] => states.flatMap((s, i) => {
    if (s.state !== name) return [];
    const end = states[i + 1]?.t_s ?? call.close?.t_s ?? last;
    return end > s.t_s ? [[s.t_s, end] as Span] : [];
  });
  const caller = call.turns.flatMap((t) =>
    t.user_start_s != null && t.user_end_s != null ? [{ turn: t.index, span: [t.user_start_s, t.user_end_s] as Span }] : []);
  return { end_s: last, caller, speaking: of("speaking"), thinking: of("thinking") };
}

const STEPS_S = [1, 2, 3, 5, 10, 15, 30, 60, 120, 300];

/** A time axis that starts at zero: the smallest round step that needs at most `maxSteps` of them. */
export function timeAxis(max_ms: number, maxSteps: number): { step_ms: number; max_ms: number; ticks_ms: number[] } {
  const span = Math.max(max_ms, 1);
  const step_s = STEPS_S.find((s) => span / (s * 1000) <= maxSteps) ?? STEPS_S[STEPS_S.length - 1];
  const step_ms = step_s * 1000;
  const top = Math.ceil(span / step_ms) * step_ms;
  return { step_ms, max_ms: top, ticks_ms: Array.from({ length: top / step_ms + 1 }, (_, i) => i * step_ms) };
}

/**
 * Which labels fit along a strip: always the emphasised one, then the others left to right
 * when their centre is at least `minGap` (a fraction of the strip) from every label already kept.
 */
export function spacedLabels(centres: number[], keep: number, minGap: number): Set<number> {
  const shown = new Set<number>(keep >= 0 ? [keep] : []);
  centres.forEach((c, i) => {
    if (shown.has(i)) return;
    if ([...shown].every((j) => Math.abs(centres[j] - c) >= minGap)) shown.add(i);
  });
  return shown;
}
