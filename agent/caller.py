"""A caller that joins a real LiveKit room and talks to the agent out loud.

    uv run caller.py --script booking            # scripted lines, agent v2
    uv run caller.py --script booking --version v1 --fault tool_error

Ported from SuperClock's measure.py. It mints its own join token (keys from
.env.local), joins as a participant, speaks each line as Kokoro audio in a
different voice from the agent's (am_michael), in real time, with silence in
between, and waits for the agent's turn to end before the next line. So the
path exercised is the full one: VAD, whisper, Gemma, tools, Kokoro, LiveKit.

The agent records the call; this side only drives it and returns the call id.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import secrets
import time
from collections.abc import Awaitable, Callable
from pathlib import Path

import numpy as np
from livekit import api, rtc

from kokoro_tts import SAMPLE_RATE, KokoroTTS

ROOT = Path(__file__).resolve().parent.parent
CALLS_DIR = ROOT / "data" / "calls"
CALLER_VOICE = os.getenv("CALLER_VOICE", "am_michael")
TURN_LIMIT_S = 45.0   # longest wait for the agent to finish one turn
SETTLE_S = 1.4        # agent must stay listening this long for its turn to count as over
FRAME_MS = 20

SCRIPTS = {
    "booking": [
        "Hi, I'd like to book a cleaning on Thursday. What times do you have?",
        "Two in the afternoon, please. My name is Jordan Lee.",
        "Yes, that's right.",
        "Great, thanks. Bye.",
    ],
    "short": ["Hi, are you open on Friday?", "Thanks, bye."],
}

NextLine = Callable[[list[dict]], Awaitable[str | None]]


def load_env() -> None:
    env = ROOT / ".env.local"
    for line in env.read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def pcm_to_frames(pcm: bytes) -> list[rtc.AudioFrame]:
    per = SAMPLE_RATE * FRAME_MS // 1000
    step = per * 2
    out = []
    for off in range(0, len(pcm), step):
        chunk = pcm[off : off + step].ljust(step, b"\x00")
        out.append(rtc.AudioFrame(chunk, SAMPLE_RATE, 1, per))
    return out


class Line:
    """The caller's side of the room: audio out, agent state and agent words in."""

    def __init__(self, room: rtc.Room) -> None:
        self.room = room
        self.source = rtc.AudioSource(SAMPLE_RATE, 1)
        self.state = "initializing"
        self.state_at = time.monotonic()
        self.agent_lines: list[str] = []

        @room.on("participant_attributes_changed")
        def _attrs(changed: dict, p: rtc.Participant) -> None:
            if "lk.agent.state" in changed:
                self.state, self.state_at = changed["lk.agent.state"], time.monotonic()

        def on_text(reader: rtc.TextStreamReader, identity: str) -> None:
            if identity == room.local_participant.identity:
                return

            async def read() -> None:
                text = "".join([chunk async for chunk in reader]).strip()
                if text:
                    self.agent_lines.append(text)

            asyncio.ensure_future(read())

        room.register_text_stream_handler("lk.transcription", on_text)

    async def publish(self) -> None:
        track = rtc.LocalAudioTrack.create_audio_track("mic", self.source)
        await self.room.local_participant.publish_track(
            track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))

    async def play(self, frames: list[rtc.AudioFrame]) -> None:
        start = time.monotonic()
        for i, f in enumerate(frames):
            await self.source.capture_frame(f)
            ahead = start + (i + 1) * FRAME_MS / 1000 - time.monotonic()
            if ahead > 0:
                await asyncio.sleep(ahead)

    async def silence(self, seconds: float) -> None:
        await self.play(pcm_to_frames(b"\x00\x00" * int(SAMPLE_RATE * seconds)))

    def _agent_state(self) -> str:
        for p in self.room.remote_participants.values():
            if s := p.attributes.get("lk.agent.state"):
                return s
        return self.state

    async def wait_agent_turn(self, *, must_leave_listening: bool) -> bool:
        """Feed silence until the agent has taken its turn and is listening again."""
        deadline = time.monotonic() + TURN_LIMIT_S
        left = not must_leave_listening
        while time.monotonic() < deadline:
            await self.silence(0.2)
            s = self._agent_state()
            if s in ("thinking", "speaking"):
                left = True
            elif left and s == "listening" and time.monotonic() - self.state_at > SETTLE_S:
                return True
        return False


def mint_token(room: str, identity: str, attrs: dict[str, str]) -> str:
    return (api.AccessToken(os.environ["LIVEKIT_API_KEY"], os.environ["LIVEKIT_API_SECRET"])
            .with_identity(identity).with_name("Caller")
            .with_grants(api.VideoGrants(room_join=True, room=room))
            .with_attributes(attrs).to_jwt())


async def run_call(next_line: NextLine, *, version: str = "v2", source: str = "harness",
                   scenario: str | None = None, fault: str = "", voice: KokoroTTS | None = None,
                   max_turns: int = 10) -> str:
    load_env()
    call_id = f"call-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(2)}"
    attrs = {"calllab.version": version, "calllab.source": source,
             "calllab.scenario": scenario or "", "calllab.fault": fault}
    voice = voice or KokoroTTS(voice=CALLER_VOICE)
    await asyncio.wrap_future(voice._warmup)

    room = rtc.Room()
    line = Line(room)
    await room.connect(os.environ["LIVEKIT_URL"], mint_token(call_id, "caller-" + call_id[-4:], attrs))
    await line.publish()
    print(f"{call_id}: joined, version {version}, fault {fault or 'none'}")

    transcript: list[dict] = []
    # the agent greets first
    await line.wait_agent_turn(must_leave_listening=True)
    seen = 0
    for _ in range(max_turns):
        new, seen = line.agent_lines[seen:], len(line.agent_lines)
        if new:
            transcript.append({"role": "agent", "text": " ".join(new)})
            print(f"  agent:  {transcript[-1]['text']}")
        text = await next_line(transcript)
        if not text:
            break
        transcript.append({"role": "caller", "text": text})
        print(f"  caller: {text}")
        await line.play(pcm_to_frames(await voice.render_async(text)))
        if not await line.wait_agent_turn(must_leave_listening=True):
            print("  (agent did not finish its turn in time)")
    await line.silence(0.5)
    await room.disconnect()

    path = CALLS_DIR / f"{call_id}.json"
    for _ in range(40):
        if path.exists():
            break
        await asyncio.sleep(0.25)
    print(f"{call_id}: {'recorded at ' + str(path.relative_to(ROOT)) if path.exists() else 'NOT recorded'}")
    return call_id


def scripted(lines: list[str]) -> NextLine:
    it = iter(lines)

    async def next_line(_transcript: list[dict]) -> str | None:
        return next(it, None)

    return next_line


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--script", default="booking", choices=sorted(SCRIPTS))
    ap.add_argument("--version", default="v2")
    ap.add_argument("--fault", default="", choices=["", "tool_error", "tool_timeout"])
    a = ap.parse_args()
    print(f"load average {os.getloadavg()[0]:.1f}")
    call_id = asyncio.run(run_call(scripted(SCRIPTS[a.script]), version=a.version, fault=a.fault))
    path = CALLS_DIR / f"{call_id}.json"
    if path.exists():
        call = json.loads(path.read_text())
        print(f"outcome {call['outcome']}, {len(call['turns'])} turns")
        for t in call["turns"]:
            s = t["stages"]
            print(f"  turn {t['index']}: e2e {s['e2e_ms']} ms, eou {s['eou_ms']}, stt {s['stt_ms']}, "
                  f"llm ttft {s['llm_ttft_ms']}, tts {s['tts_ttfb_ms']}, tools {[x['name'] for x in t['tools']]}")


if __name__ == "__main__":
    main()
