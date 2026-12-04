"""Call Lab voice agent: Robin, the receptionist at the fictional Riverside Dental.

    scripts/services.sh start     # livekit-server, whisper-server and this agent (`main.py start`)
    uv run main.py console        # this Mac's mic and speakers, no LiveKit server

The agent joins every new room on the server. The caller's participant attributes
choose the agent version and label the call:

    calllab.version   v1 | v2 (default v2)
    calllab.source    harness | eval | browser
    calllab.scenario  eval scenario id, if any
    calllab.fault     "" | tool_error | tool_timeout (a seeded fault, recorded as such)

Every call is written to data/calls/<room>.json when the session closes.
"""

from __future__ import annotations

import logging
import time
from pathlib import Path

from livekit.agents import AgentServer, JobContext, cli

from recorder import CallRecorder
from stack import build_session, kokoro_engine
from versions import DEFAULT_VERSION, GREETING, VERSIONS, build_agent

log = logging.getLogger("calllab")
CALLS_DIR = Path(__file__).resolve().parent.parent / "data" / "calls"


def lab_load(server: AgentServer) -> float:
    """Load as LiveKit sees it: this worker's own jobs, not the whole Mac's CPU.

    The default reports system CPU, which on a busy Mac sits high enough that the
    server stops dispatching ("no servers available"). Learned in SuperClock.
    """
    return min(len(server.active_jobs) * 0.25, 1.0)


server = AgentServer(load_fnc=lab_load)


@server.rtc_session()
async def entrypoint(ctx: JobContext) -> None:
    kokoro_engine()  # load and warm Kokoro before the caller is waiting on it
    if ctx.is_fake_job():
        attrs: dict[str, str] = {"calllab.source": "console"}
        room_name = f"console-{time.strftime('%Y%m%d-%H%M%S')}"
    else:
        await ctx.connect()
        try:
            participant = await ctx.wait_for_participant()
        except RuntimeError:
            log.info("the caller left before the agent arrived")
            return
        attrs = dict(participant.attributes)
        room_name = ctx.room.name

    version = attrs.get("calllab.version") or DEFAULT_VERSION
    if version not in VERSIONS:
        version = DEFAULT_VERSION
    fault = attrs.get("calllab.fault", "")
    agent, _calendar = build_agent(version, fault)
    session = build_session()
    rec = CallRecorder(room_name, version=version, source=attrs.get("calllab.source", "unknown"),
                       fault=fault, scenario=attrs.get("calllab.scenario") or None, room=room_name)
    rec.attach(session)

    written = False

    def write(*_: object) -> None:
        nonlocal written
        if not written:
            written = True
            path = rec.write(CALLS_DIR)
            log.info("call recorded: %s", path)

    session.on("close", write)

    async def on_shutdown() -> None:
        write()

    ctx.add_shutdown_callback(on_shutdown)
    log.info("call %s version=%s fault=%s", room_name, version, fault or "none")
    await session.start(agent=agent, room=ctx.room)
    session.say(GREETING)


if __name__ == "__main__":
    cli.run_app(server)
