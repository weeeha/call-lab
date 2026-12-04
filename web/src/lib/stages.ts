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
