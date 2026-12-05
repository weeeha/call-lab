// Mirrors agent/recorder.py (calls) and agent/evals.py (eval runs). Null means "not measured", never zero.

export type Outcome = "completed" | "degraded" | "failed" | "abandoned";

export interface Stages {
  eou_ms: number | null;
  stt_ms: number | null;
  hook_ms: number | null;
  llm_ttft_ms: number | null;
  llm_ttfs_ms: number | null;
  tts_ttfb_ms: number | null;
  e2e_ms: number | null;
}

export interface LlmRound {
  start_s: number;
  ttft_ms: number | null;
  duration_ms: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cancelled: boolean;
}

export interface ToolCall {
  name: string;
  args: unknown;
  output: unknown;
  error: string | null;
  start_s: number | null;
  ms: number | null;
}

export interface Turn {
  index: number;
  user_text: string | null;
  user_start_s: number | null;
  user_end_s: number | null;
  agent_text: string | null;
  interrupted: boolean;
  agent_start_s: number | null;
  agent_end_s: number | null;
  stages: Stages;
  llm: LlmRound[];
  tools: ToolCall[];
  errors: { source: string; message: string }[];
}

export interface CallError {
  t_s: number;
  source: string;
  message: string;
  recoverable: boolean;
  turn: number | null;
}

export interface Call {
  id: string;
  room: string;
  version: string;
  source: string;
  scenario: string | null;
  fault: string | null;
  started_at: string;
  duration_s: number;
  outcome: Outcome;
  load_avg: number | null;
  turns: Turn[];
  errors: CallError[];
  states: { t_s: number; state: string }[];
  close: { t_s: number; reason: string; error: string | null } | null;
}

export interface CallSummary {
  id: string;
  version: string;
  source: string;
  scenario: string | null;
  fault: string | null;
  started_at: string;
  duration_s: number;
  outcome: Outcome;
  turns: number;
  slowest_reply_ms: number | null;
  replies_ms: number[]; // every timed reply in the call, in turn order
  tool_errors: number;
  errors: number;
}

export interface Skipped {
  file: string;
  error: string;
}

export interface Criterion {
  text: string;
  pass: boolean;
  reason: string;
}

export interface EvalResult {
  scenario: string;
  version: string;
  run?: number; // 1 to N with evals.py --repeat N; absent in runs recorded before repeats existed
  call_id: string | null;
  pass: boolean | null;
  criteria: Criterion[];
  error: string | null;
}

export interface EvalRun {
  id: string;
  started_at: string;
  finished_at?: string;
  versions: string[];
  repeat?: number; // calls per scenario and version
  scenarios: { id: string; title: string; rubric: string[]; fault: string }[];
  load_avg_start: number | null;
  note?: string; // what went wrong during the run, written by hand after it
  results: EvalResult[];
}
