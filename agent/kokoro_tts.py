"""Kokoro-82M as a LiveKit voice, run inside the agent process (no server, no HTTP).

LiveKit hands this one sentence at a time, so the time to first audio is the
time to synthesize the first sentence of a reply.

    uv run kokoro_tts.py     # time it alone on a few lines (ported unchanged from the Interview Simulator spike)
"""

from __future__ import annotations

import asyncio
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro
from livekit.agents import DEFAULT_API_CONNECT_OPTIONS, APIConnectOptions, tts, utils

MODEL_DIR = Path(os.getenv("KOKORO_DIR", Path.home() / "models/kokoro"))
SAMPLE_RATE = 24000


class KokoroTTS(tts.TTS):
    def __init__(self, *, voice: str = "af_heart", speed: float = 1.0) -> None:
        super().__init__(
            capabilities=tts.TTSCapabilities(streaming=False),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
        )
        self._kokoro = Kokoro(
            str(MODEL_DIR / "kokoro-v1.0.onnx"), str(MODEL_DIR / "voices-v1.0.bin")
        )
        self._voice = voice
        self._speed = speed
        # One dedicated thread, for two reasons. The phonemizer keeps its loaded
        # espeak backend in a per-thread cache, so on a shared thread pool every
        # sentence landed on a fresh thread and reloaded espeak (0.35 to 0.5 s each).
        # And two syntheses at once on the same cores are both slower.
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="kokoro")
        # Load espeak and run the model once on that thread before the first real sentence.
        self._warmup = self._worker.submit(self.render, "Okay.")

    async def render_async(self, text: str) -> bytes:
        return await asyncio.get_running_loop().run_in_executor(self._worker, self.render, text)

    def render(self, text: str) -> bytes:
        """Blocking: text in, 24 kHz mono 16-bit PCM out."""
        samples, rate = self._kokoro.create(text, voice=self._voice, speed=self._speed, lang="en-us")
        assert rate == SAMPLE_RATE
        return (np.clip(samples, -1.0, 1.0) * 32767).astype(np.int16).tobytes()

    def synthesize(
        self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> tts.ChunkedStream:
        return _KokoroStream(tts=self, input_text=text, conn_options=conn_options)


class _KokoroStream(tts.ChunkedStream):
    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        engine: KokoroTTS = self._tts  # type: ignore[assignment]
        output_emitter.initialize(
            request_id=utils.shortuuid(),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
            mime_type="audio/pcm",
        )
        pcm = await engine.render_async(self.input_text)
        output_emitter.push(pcm)
        output_emitter.flush()


if __name__ == "__main__":
    lines = [
        "Got it.",
        "Thanks for that. So why this company, specifically?",
        "That's good to know, Toronto works well for us and a four-week notice period is standard.",
    ]
    t0 = time.perf_counter()
    voice = KokoroTTS()
    voice._warmup.result()
    print(f"load and warm-up {time.perf_counter() - t0:.2f} s, load average {os.getloadavg()[0]:.0f}")
    out = Path(__file__).parent / "results" / "kokoro-samples"
    out.mkdir(parents=True, exist_ok=True)
    import wave

    # How the old wiring behaved: a fresh thread per sentence, so espeak reloads each time.
    for line in lines:
        t0 = time.perf_counter()
        with ThreadPoolExecutor(max_workers=1) as fresh:
            fresh.submit(voice.render, line).result()
        print(f"fresh thread: {time.perf_counter() - t0:5.2f} s  {line}")

    for rep in range(2):
        for n, line in enumerate(lines):
            t0 = time.perf_counter()
            pcm = voice._worker.submit(voice.render, line).result()
            took = time.perf_counter() - t0
            audio_s = len(pcm) / 2 / SAMPLE_RATE
            print(f"pass {rep + 1}: {took:5.2f} s for {audio_s:4.1f} s of audio ({audio_s / took:4.1f}x real time)  {line}")
            if rep == 0:
                with wave.open(str(out / f"line{n + 1}.wav"), "wb") as w:
                    w.setnchannels(1), w.setsampwidth(2), w.setframerate(SAMPLE_RATE)
                    w.writeframes(pcm)
