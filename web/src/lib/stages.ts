import type { Turn } from "./types";

export type SegmentKind = "eot" | "llm" | "tool" | "tts";

export interface Segment {
  kind: SegmentKind;
  label: string;
  start_ms: number; // from the moment the caller stopped speaking
  ms: number;
  failed?: boolean;
}

export interface Waterfall {
  segments: Segment[];
  total_ms: number | null; // caller stopped to agent audio started (LiveKit's e2e_latency)
  missing: string[]; // stages this turn never reported; drawn as absent, never as zero
}

const ms = (s: number) => Math.round(s * 1000);

/**
 * Where one reply's latency went, on one clock. LiveKit reports llm_node_ttft for the last LLM
 * round only, so a tool round before it is invisible in the per-message metrics; here every
 * round and tool call is placed from its own recorded start time.
 */
export function turnSegments(turn: Turn): Waterfall | null {
  if (turn.user_end_s == null) return null;
  const base = turn.user_end_s;
  const st = turn.stages;
  const segments: Segment[] = [];
  const missing: string[] = [];

  if (st.eou_ms != null) segments.push({ kind: "eot", label: "End of turn", start_ms: 0, ms: st.eou_ms });
  else missing.push("end of turn");

  const rounds = [...turn.llm].sort((a, b) => a.start_s - b.start_s);
  if (!rounds.length) missing.push("LLM");
  rounds.forEach((r, i) => {
    const last = i === rounds.length - 1;
    const len = last ? (st.llm_ttfs_ms ?? r.ttft_ms) : (r.duration_ms ?? r.ttft_ms);
    if (len == null) return;
    segments.push({ kind: "llm", label: last ? "LLM to first sentence" : "LLM, tool round",
      start_ms: ms(r.start_s - base), ms: len });
  });

  for (const t of turn.tools) {
    if (t.start_s == null || t.ms == null) continue;
    segments.push({ kind: "tool", label: t.name, start_ms: ms(t.start_s - base), ms: t.ms, failed: !!t.error });
  }

  if (st.tts_ttfb_ms != null && turn.agent_start_s != null) {
    segments.push({ kind: "tts", label: "Speech", start_ms: ms(turn.agent_start_s - base) - st.tts_ttfb_ms, ms: st.tts_ttfb_ms });
  } else missing.push("speech");

  segments.sort((a, b) => a.start_ms - b.start_ms);
  const total_ms = st.e2e_ms ?? (turn.agent_start_s != null ? ms(turn.agent_start_s - base) : null);
  return { segments, total_ms, missing };
}

export interface Lane {
  kind: SegmentKind;
  label: string;
  segments: Segment[];
  failed: boolean;
}

const LANES: [SegmentKind, string][] = [["eot", "End of turn"], ["llm", "LLM"], ["tool", "Tool"], ["tts", "Speech"]];

/**
 * One reply as rows on a shared clock. The caller waits until the first audio, so only the work
 * that began before it explains the wait; what the LLM did after audio started is listed apart.
 * A reply that never produced audio keeps every segment.
 */
export function replyLanes(w: Waterfall): { lanes: Lane[]; after: Segment[]; end_ms: number } {
  const total = w.total_ms;
  const before = total == null ? w.segments : w.segments.filter((s) => s.start_ms < total);
  const after = total == null ? [] : w.segments.filter((s) => s.start_ms >= total);
  const lanes = LANES.flatMap(([kind, name]) => {
    const segments = before.filter((s) => s.kind === kind);
    if (!segments.length) return [];
    const label = kind === "tool" ? [...new Set(segments.map((s) => s.label))].join(", ")
      : kind === "llm" && segments.length > 1 ? `LLM, ${segments.length} rounds` : name;
    return [{ kind, label, segments, failed: segments.some((s) => s.failed) }];
  });
  const end_ms = total ?? Math.max(0, ...before.map((s) => s.start_ms + s.ms));
  return { lanes, after, end_ms };
}

/** The part of the wait to name in a sentence: the longest piece of work that began before the audio. */
export function longestPart(w: Waterfall): Segment | undefined {
  const total = w.total_ms;
  return [...w.segments].filter((s) => total == null || s.start_ms < total).sort((a, b) => b.ms - a.ms)[0];
}
