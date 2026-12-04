"""Local voice stack. Every model runs on Nick's machines; no paid calls.

    ears   whisper-server on the Mac   (large-v3-turbo, OpenAI-style path, :8891)
    brain  llama-server on ArtPC       (Gemma, OpenAI-style chat with tools, :8080)
    voice  Kokoro-82M in this process  (one dedicated thread, see kokoro_tts.py)

Ported from SuperClock's voice-agent/stack.py (itself from the Interview Simulator
spike). The OpenClaw brain is replaced by Gemma directly; the silence policy, the
sentence splitter and the text clean-up are kept as they were measured there.
"""

from __future__ import annotations

import os
import re

import httpx2
from livekit.agents import APIConnectOptions, AgentSession, SessionConnectOptions, tokenize, tts
from livekit.agents.voice.turn import TurnHandlingOptions
from livekit.plugins import openai, silero

STT_URL = os.getenv("STT_URL", "http://127.0.0.1:8891/v1")
# Any name except "whisper-1": that one makes the plugin ask for verbose_json.
STT_MODEL = os.getenv("STT_MODEL", "whisper-large-v3-turbo")
LLM_URL = os.getenv("LLM_URL", "http://192.168.100.2:8080/v1")
LLM_MODEL = os.getenv("LLM_MODEL", "gemma-4-26B-A4B-it")
KOKORO_VOICE = os.getenv("KOKORO_VOICE", "af_heart")
MIN_SENTENCE_LEN = int(os.getenv("MIN_SENTENCE_LEN", "5"))


def silence_policy() -> TurnHandlingOptions:
    """How long the agent waits in silence before it takes its turn.

    `min_delay` is counted from the end of detected speech and adds its full
    length to every reply gap; 0.5 s is what the spike measured with.
    """
    return {
        "turn_detection": "vad",
        "endpointing": {
            "min_delay": float(os.getenv("ENDPOINT_MIN_DELAY", "0.5")),
            "max_delay": float(os.getenv("ENDPOINT_MAX_DELAY", "3.0")),
        },
        # VAD interruption, never "adaptive": left on auto, LiveKit Agents tries
        # LiveKit's hosted interruption model, and nothing here leaves the house.
        "interruption": {"mode": "vad"},
    }


_EMOJI = re.compile(
    "[\U0001f000-\U0001faff\U00002600-\U000027bf\U00002b00-\U00002bff\U0000fe00-\U0000fe0f\U0000200d\U000020e3]+"
)
_MD = [
    (re.compile(r"```.*?```", re.S), " "),
    (re.compile(r"`([^`]*)`"), r"\1"),
    (re.compile(r"!?\[([^\]]*)\]\([^)]*\)"), r"\1"),
    (re.compile(r"(\*\*|__)(.+?)\1"), r"\2"),
    (re.compile(r"(?<!\w)[*_](\S(?:.*?\S)?)[*_](?!\w)"), r"\1"),
    (re.compile(r"^\s{0,3}#{1,6}\s*", re.M), ""),
    (re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+", re.M), ""),
    (re.compile(r"^\s*>\s?", re.M), ""),
]


def speakable(text: str) -> str:
    """Text with markdown emphasis, headings, list markers, code ticks and emoji removed."""
    for pattern, repl in _MD:
        text = pattern.sub(repl, text)
    text = _EMOJI.sub("", text)
    return " ".join(text.split())


async def speakable_transform(chunks):
    async for chunk in chunks:
        lead = chunk[: len(chunk) - len(chunk.lstrip())]
        trail = chunk[len(chunk.rstrip()) :]
        core = speakable(chunk)
        yield f"{lead}{core}{trail}" if core else lead or trail


TTS_TEXT_TRANSFORMS = ["filter_markdown", "filter_emoji", speakable_transform]

_ENGINE = None


def kokoro_engine(voice: str = KOKORO_VOICE):
    global _ENGINE
    if _ENGINE is None:
        from kokoro_tts import KokoroTTS

        _ENGINE = KokoroTTS(voice=voice)
    return _ENGINE


def build_voice() -> tts.TTS:
    # LiveKit's default splitter glues any sentence under 20 characters onto the
    # next one, so "Sure." would wait for the whole following sentence.
    return tts.StreamAdapter(
        tts=kokoro_engine(),
        sentence_tokenizer=tokenize.blingfire.SentenceTokenizer(
            min_sentence_len=MIN_SENTENCE_LEN, retain_format=True
        ),
    )


def build_brain() -> openai.LLM:
    return openai.LLM(
        model=LLM_MODEL,
        base_url=LLM_URL,
        api_key="local",
        temperature=0.3,
        timeout=httpx2.Timeout(30.0, connect=3.0),
    )


def build_ears() -> openai.STT:
    return openai.STT(model=STT_MODEL, base_url=STT_URL, api_key="local", language="en")


# One retry at most: a retried turn is visible in the record as a second LLM request.
BRAIN_CONN = APIConnectOptions(max_retry=1, timeout=30.0)


def build_session() -> AgentSession:
    return AgentSession(
        vad=silero.VAD.load(),
        stt=build_ears(),
        llm=build_brain(),
        tts=build_voice(),
        turn_handling=silence_policy(),
        tts_text_transforms=TTS_TEXT_TRANSFORMS,
        user_away_timeout=None,
        conn_options=SessionConnectOptions(llm_conn_options=BRAIN_CONN),
    )
