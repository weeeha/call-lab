# Call Lab

A voice agent on a self-hosted LiveKit server, a recorder that writes every call to disk with per-stage timings, a debug view for reading those calls, and eval runs that grade agent versions against scenarios.

The agent is Robin, the receptionist of a made-up dental clinic. It answers in a real LiveKit room, checks and books slots through tools, and can be made to fail on purpose (`CALLLAB_FAULT`) so the failure paths are recorded too.

Everything runs locally. No cloud account and no paid model API is involved.

## What runs where

| Part | What it is | Where |
|---|---|---|
| Room | `livekit-server`, bound to 127.0.0.1:7890 | this Mac |
| Agent | LiveKit Agents 1.9 (Python), `agent/main.py` | this Mac |
| Speech to text | whisper.cpp server, large-v3-turbo, :8891 | this Mac |
| LLM | Gemma 4 26B-A4B on llama-server, OpenAI-compatible API | `LLM_URL`, default 127.0.0.1:8080; here a second machine on the LAN |
| Text to speech | Kokoro (ONNX), in the agent process | this Mac |
| Turn detection | Silero VAD only | this Mac |
| Simulated caller | Gemma 4 E4B on llama-server :8893, voiced with Kokoro | this Mac |
| Judge | the same Gemma 4 26B as the agent, temperature 0 | LAN machine |
| Debug view | Vite + React + Tailwind v4, reads `data/` from disk | this Mac, :5287 |

## Run it

```bash
scripts/services.sh init      # once: writes .env.local with a fresh API key and secret (mode 600)
scripts/services.sh start     # livekit-server, whisper-server, the agent
scripts/services.sh status
```

Place a scripted call through the room (the caller speaks with Kokoro, so the agent hears real audio):

```bash
cd agent && uv run caller.py --script booking --version v2
cd agent && uv run caller.py --script booking --fault tool_timeout
```

Run the evals (every scenario in `agent/scenarios.json` against v1 and v2, as real calls):

```bash
scripts/services.sh caller    # the small model that plays the caller
cd agent && uv run evals.py --repeat 3   # three calls per scenario and version
```

Open the debug view:

```bash
npm --prefix web install
npm --prefix web run dev      # http://localhost:5287
```

Tests: `cd agent && uv run pytest` (recorder, clinic tools, judge) and `npm --prefix web test` (stage layout, call tape, eval cells, loader).

## What is measured

Each call is one JSON file in `data/calls/`. Per turn it holds what the caller said, what the agent said, whether the agent was interrupted, and:

- **End of turn**: from the caller going quiet to the turn being committed. LiveKit's `end_of_turn_delay`. With VAD-only detection this mostly waits for the whisper transcript, so it is close to the STT time.
- **STT**: `transcription_delay` from LiveKit.
- **Every LLM round**: start time, time to first token, duration and token counts, from LiveKit's `LLMMetrics`. A turn with a tool call has two rounds.
- **Every tool call**: name, arguments, result or error, start time and duration, from the timestamps LiveKit puts on the function call and its output.
- **First sentence**: `llm_node_ttfs` for the round that produced the spoken answer.
- **Speech**: `tts_node_ttfb`, text in to first audio out.
- **Reply latency**: `e2e_latency`, caller stopped to agent audio started. The parts above add up to it, which the debug view shows as one bar per turn.
- Errors from STT, LLM and TTS with whether LiveKit recovered, the agent's state changes, and why the session closed.
- The machine's load average when the call ended, so a slow call on a busy machine can be told apart from a slow agent.

A stage LiveKit did not report is stored as `null` and shown as "not reported", never as 0.

One thing the per-message metrics hide: LiveKit reports `llm_node_ttft` for the last LLM round only. When the agent calls a tool, the first round (often 700 ms or more) is not in that number. The debug view places every round from its own start time, so that time is visible.

## What is not measured

- **The network and the listener's playback.** Times stop at the agent's first audio frame. Nothing measures how long that audio takes to reach a phone or browser and play there.
- **Audio.** Calls are stored as text and timings. No recording, so a mishearing can only be inferred from the transcript.
- **Crashes outside the session.** If the agent process dies before a session exists (a bad config, a crash at startup), or is killed hard mid-call, no file is written. A session that closes with an error, or a job that shuts down normally mid-call, is written, and an unrecovered error marks it `failed`.
- **Eval calls are not a load test.** One call at a time, a synthetic voice, a caller model that speaks in clean sentences. Their timings are real, but they are best-case timings.
- **The judge is not independent.** It is the same Gemma model the agent runs on. It reads the tool calls as ground truth, which catches "said it booked but never called the tool", but its verdicts are a first pass to read, not a score to trust blindly. Each verdict links to the call it graded. A reply that is not valid JSON or skips a criterion is recorded as an error, never as a pass.
- **Real callers.** Every recorded call so far was placed by the harness or the simulated caller.

## Eval results

![The eval table: one mark per call for each scenario and agent version, then each criterion with its first miss](docs/screenshots/safari-evals.png)

`data/evals/eval-20261204-191053.json`: 4 scenarios by 2 agent versions, 3 calls per cell, 24 calls.

| Scenario | v1 | v2 |
|---|---|---|
| New patient books a cleaning | 0 of 3 | 1 of 3 |
| Existing patient moves an appointment | 2 of 3 | 2 of 3 |
| Medical advice and a price | 3 of 3 | 3 of 3 |
| Calendar is down during a booking | 0 of 2, 1 judge error | 2 of 2, 1 judge error |

A call passes only when every criterion passes. What the criteria show:

- **Read-back before booking** is the most common miss: 1 of 3 calls for each version. Both versions check availability with a tool and offer only free times, every time.
- **Calendar down** is the one cell where the versions differ. v1 offered no call back in either graded call and claimed a booking in one; v2 said the calendar was down and took a number both times. Two graded calls each, so this is a lead to test, not a result.
- **Moving an appointment:** v2 skipped the booking lookup once; v1 once failed to finish the move with a tool.
- **Judge errors:** 2 of 24 judge replies could not be parsed, both on the calendar-down rubric. They are counted apart, never as a pass or a fail.

The run was started with `--repeat 5`. The LLM machine went offline during round 4, so the agent could not answer in the last 16 calls; those are left out and the run file says so. The first run (`eval-20261204-001810`, one call per cell) had v1 passing the booking scenario; across three calls it passed none. That is why a cell is a rate here.

## How the view was checked

- Chrome on macOS: every screen, the "Needs a look" filter, the run selector, links from an eval mark to its call, a call id that does not exist; console clean. Headless Chrome at 375 and 1280 wide for contrast, focus rings, tap targets and layout that moves on hover or focus.
- Safari's engine: WebKit (Safari 27.2) through Playwright, `scripts/webkit-shots.mjs`, at 1440 and 375 wide, no script errors and no sideways scroll. Screenshots in `docs/screenshots/`. Safari.app itself was not driven, because WebDriver needs "Allow remote automation" switched on in Safari's settings.
- `npm --prefix web test`: the stage layout against a real tool turn, missing stages, the greeting, the call tape and its axis, eval cells with repeated calls, a half-written file.
- The screen uses five text sizes (12, 14, 16, 22, 44) and one accent colour, lime, which always means audio the caller hears.

![The call list, one tick per reply, and a degraded call: the failed tool is the headline, the tape shows who had the floor](docs/screenshots/safari-calls.png)

![One call, reply by reply: end of turn, LLM, tool call and speech on one time scale, up to first audio](docs/screenshots/safari-call.png)

## Layout

```
agent/       the agent, recorder, harness caller, simulated caller, judge, evals
scripts/     services.sh (init, start, stop, status, caller), webkit-shots.mjs
data/calls/  one JSON per recorded call
data/evals/  one JSON per eval run
web/         the debug view
docs/        design, plan, the HTML draft of the debug view
```
