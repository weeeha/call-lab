# Call Lab: design

Date: 2026-12-03. Status: approved direction (Nick, via the session that started this one). Calls marked *(my call)* were made by the building session.

## Why

Portfolio build for LiveKit's Senior Product Designer, Developer Platform role. That role designs how developers test, evaluate and debug voice agents. Call Lab shows, with a working build on real LiveKit, that Nick can design the screen a developer opens at 2am to find out why their agent failed a call, and the eval loop that tells them whether the next version is better.

## Goals

- A real LiveKit voice agent running in a real room on a self-hosted `livekit-server`, local models only.
- Every call recorded: turns, transcripts, per-stage timings (end of speech detection, speech to text, LLM first token, text to speech first audio), tool calls, interruptions, errors.
- A debug view: call list, turn-by-turn timeline with latency per stage, tool calls, failed-call drill-down.
- Eval runs: a simulated caller with a goal, an LLM judge with a rubric, pass/fail per agent version, shown in the debug view.
- A README that says plainly what is measured and what is not.

## Non-goals

- Production hosting of the agent, auth, multi-tenant anything.
- LiveKit Cloud, paid APIs, Gemini.
- Recording audio files (transcripts and timings only, for now).

## Anti-goals

- Faked numbers. Every timing on screen comes from a recorded call; a seeded fault is labeled as seeded.
- A generic dashboard look. It must read as a debugger, not a SaaS analytics template.

## Approaches considered

1. **Python agent + JSON call files + Vite/React view reading them** *(picked, my call)*. The agent writes one JSON file per call; the web app reads the folder through a small Vite middleware in dev and a prebuilt index for a static deploy. Simple, diffable, deploys as static files.
2. Python agent + SQLite + API server. More query power than this needs; adds a server to run and a database to ship.
3. OpenTelemetry collector + Jaeger-style trace UI. Closest to "real observability", but the screen would be Jaeger's, not Nick's design, which defeats the point.

## How it is built

- **Agent** (`agent/`, Python 3.12, uv, LiveKit Agents 1.8): ported from the Interview Simulator spike and SuperClock `voice-agent/` (`stack.py`, `kokoro_tts.py`). Ears: `whisper-server` on the Mac (:8891, large-v3-turbo). Brain: Gemma on ArtPC's `llama-server` (OpenAI-compatible, :8080). Voice: Kokoro in-process. Silero VAD, VAD turn detection (never LiveKit's hosted models).
- **Persona** *(my call)*: the front desk of a fictional dental clinic, "Riverside Dental". Booking is the canonical voice-agent job and gives real tool calls (`find_slots`, `book_appointment`, `lookup_booking`, `cancel_booking`) against an in-process fake calendar.
- **Agent versions** *(my call)*: `v1` and `v2` differ only in prompt and tools (for example v2 confirms details back and can reschedule). Evals compare them. Differences in outcomes are whatever the judge finds; nothing is scripted to fail.
- **Recorder**: subscribes to `AgentSession` events (`metrics_collected`, `user_input_transcribed`, `conversation_item_added`, `function_tools_executed`, `agent_state_changed`, `speech_created`, `error`, `close`) and writes `data/calls/<call-id>.json` at session close. Turns are assembled by `speech_id` from the metrics events. Stage numbers are LiveKit's own metrics, not stopwatch guesses.
- **Callers**: (a) a harness (`caller.py`) that joins the room as a participant and speaks Kokoro audio in a different voice, ported from SuperClock `measure.py`, so the full audio path is measured; (b) an optional browser page with a mic, if time allows.
- **Evals**: a scenario file (goal, persona, rubric). The simulated caller is Gemma playing the caller with a goal; each line is spoken into the room through the harness, so eval calls are real recorded calls. The judge (Gemma, temperature 0) reads the whole transcript plus tool calls and returns per-criterion pass/fail with a reason. Results go to `data/evals/<run-id>.json`.
- **Faults** *(my call)*: a `CALLLAB_FAULT` setting can make one tool time out or fail, to produce a real failed call through the real code path. Calls made with a fault carry `fault` in their record and the view labels them.
- **Debug view** (`web/`, Vite, React, TypeScript, Tailwind v4): drafted as HTML first, unslop before and after. Screens: calls list (status, version, source, duration, worst stage, errors), call detail (turn timeline with stacked stage bars on a shared time axis, transcript, tool calls inline, errors pinned to the turn they hit), evals (scenario by version matrix, judge reasons).

## Constraints

- ArtPC is on-demand; when it is down the agent cannot think. That is itself a recordable failure.
- Load on this Mac: report `uptime` with any timing claim.
- Personal identity: repo `weeeha/call-lab` (private), noreply commit email, personal Vercel; never push to `main`.

## Left to the builder

Exact visual design (drafted first), scenario wording, rubric wording, how many eval calls per version (at least 3 scenarios by 2 versions).
