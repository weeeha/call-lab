import { useEffect, useMemo, useRef, useState } from "react";
import { msText, secondsValue, shortClock, smoothScroll, useJson } from "../lib/api";
import { longestPart, replyLanes, turnSegments, type Segment, type SegmentKind, type Waterfall } from "../lib/stages";
import { spacedLabels, tapeBlocks, timeAxis } from "../lib/tape";
import type { Call, ToolCall, Turn } from "../lib/types";
import { LoadError, Loading, OutcomeWord, ResultMark } from "./parts";

const STAGE_BG: Record<SegmentKind, string> = { eot: "bg-eot", llm: "bg-llm", tool: "bg-tool", tts: "bg-voice" };
const partName = (s: Segment) => (s.kind === "tts" ? "Speech to first audio" : s.kind === "tool" ? `The ${s.label} call` : s.label);

interface Timed { t: Turn; w: Waterfall | null }
interface FailedTool { turn: number; tool: ToolCall }

export function CallDetail({ id, version, scenarios }: { id: string; version: number; scenarios: Record<string, string> }) {
  const [retry, setRetry] = useState(0);
  const { data: call, error, loading } = useJson<Call>(`/api/calls/${id}`, version + retry);
  const turns = useMemo<Timed[]>(() => (call?.turns ?? []).map((t) => ({ t, w: turnSegments(t) })), [call]);
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => { pane.current?.scrollTo(0, 0); }, [call?.id]);

  const stale = call != null && call.id !== id; // the previous call stays on screen until the next one has loaded
  if (error && (!call || stale)) return <LoadError what={id} error={error} retry={() => setRetry((n) => n + 1)} />;
  if (!call) return <Loading what={id} />;

  // One clock for every reply, so a slow reply is visibly longer than a quick one.
  const axis = timeAxis(Math.max(0, ...turns.map(({ w }) => (w ? replyLanes(w).end_ms : 0))), 6);
  const timed = turns.filter((x) => x.w?.total_ms != null);
  const slowest = [...timed].sort((a, b) => b.w!.total_ms! - a.w!.total_ms!)[0];
  const slowPart = slowest && longestPart(slowest.w!);
  const failedTools: FailedTool[] = call.turns.flatMap((t) => t.tools.filter((x) => x.error).map((tool) => ({ turn: t.index, tool })));
  const clean = call.outcome === "completed" && !failedTools.length && !call.errors.length;

  return (
    <div ref={pane} aria-busy={stale && loading} className={`md:h-full md:overflow-y-auto ${stale ? "opacity-60" : ""}`}>
      <article className="overflow-x-clip px-4 pt-5 pb-16 md:px-10 md:pt-7">
        <a href="#/calls" className="mb-3 inline-flex min-h-8 items-center text-ink-2 underline decoration-line underline-offset-4 md:hidden">All calls</a>
        <div className="grid items-start gap-x-10 gap-y-5 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="lg:pt-3.5">
            <h1 className="text-xl font-semibold">
              {clean ? "Completed, no errors" : <><OutcomeWord outcome={call.outcome} />: {problemLine(call, failedTools)}</>}
            </h1>
            <ul className="mt-1.5 max-w-[70ch] space-y-1 text-ink-2 empty:hidden">
              {failedTools.map(({ turn, tool }, i) => (
                <li key={`t${i}`}><TurnLink turn={turn} />, <span className="font-mono text-xs">{tool.name}</span>: {tool.error}.</li>
              ))}
              {call.errors.map((e, i) => (
                <li key={`e${i}`}>
                  {e.turn != null && <><TurnLink turn={e.turn} />, </>}{e.source} error at {e.t_s.toFixed(1)} s, {e.recoverable ? "recovered" : "not recovered"}:{" "}
                  <span className="font-mono text-xs break-all">{e.message}</span>
                </li>
              ))}
              {call.close?.error && <li>The session closed with an error: <span className="font-mono text-xs break-all">{call.close.error}</span></li>}
            </ul>
          </div>
          {slowest && (
            <div className="lg:max-w-80 lg:text-right">
              <div className="font-mono text-big">{secondsValue(slowest.w!.total_ms!)}<span className="ml-1 text-base text-ink-2">s</span></div>
              <p className="mt-1.5 text-xs text-balance text-ink-3">
                Slowest reply, <TurnLink turn={slowest.t.index} lower />{slowPart && <>. {partName(slowPart)} was {msText(slowPart.ms)} of it</>}.
              </p>
            </div>
          )}
        </div>

        <dl className="mt-6 flex flex-wrap gap-x-7 gap-y-3 border-y border-line py-3.5">
          <Fact name="Call"><span className="font-mono break-all">{call.id}</span></Fact>
          <Fact name="Agent">{call.version}</Fact>
          <Fact name={call.scenario ? "Eval scenario" : "Source"}>{call.scenario ? scenarios[call.scenario] ?? call.scenario : call.source}</Fact>
          {call.fault && <Fact name="Seeded fault"><span className="font-mono">{call.fault}</span></Fact>}
          <Fact name="Started"><span className="font-mono">{shortClock(call.started_at)}</span></Fact>
          <Fact name="Length"><span className="font-mono">{call.duration_s.toFixed(1)} s</span></Fact>
          {call.load_avg != null && (
            <Fact name="Machine load" title="1-minute load average on this Mac when the call ended"><span className="font-mono">{call.load_avg}</span></Fact>
          )}
        </dl>

        <Tape call={call} timed={timed} slowest={slowest} failedTools={failedTools} />

        <section className="mt-10">
          <h2 className="text-base font-semibold">Each reply, stage by stage</h2>
          <p className="mt-0.5 mb-3 text-xs text-ink-3">
            Every chart shares one time scale, 0 to {axis.max_ms / 1000} s from the moment the caller stopped speaking.
          </p>
          {turns.map(({ t, w }) => <TurnRow key={t.index} turn={t} w={w} axis={axis} />)}
          {call.close && (
            <p className="border-t border-line pt-4 text-xs text-ink-3">
              Call ended at {call.close.t_s.toFixed(1)} s: {call.close.reason.replaceAll("_", " ")}.
            </p>
          )}
        </section>
      </article>
    </div>
  );
}

function problemLine(call: Call, failedTools: FailedTool[]): string {
  const parts = [];
  if (failedTools.length) parts.push(`${[...new Set(failedTools.map((x) => x.tool.name))].join(", ")} failed`);
  if (call.errors.length) parts.push(call.errors.length === 1 ? "1 pipeline error" : `${call.errors.length} pipeline errors`);
  if (call.outcome === "abandoned") parts.push("the caller never said anything the agent heard");
  return parts.join(", ") || "see the turns below";
}

function Fact({ name, title, children }: { name: string; title?: string; children: React.ReactNode }) {
  return <div title={title}><dt className="text-xs text-ink-3">{name}</dt><dd>{children}</dd></div>;
}

const toTurn = (turn: number) => document.getElementById(`turn-${turn}`)?.scrollIntoView({ behavior: smoothScroll(), block: "start" });

function TurnLink({ turn, lower }: { turn: number; lower?: boolean }) {
  return (
    <button type="button" onClick={() => toTurn(turn)}
      className="inline-flex min-h-6 items-center text-ink underline decoration-line-2 underline-offset-4 transition-colors duration-150 hover:decoration-ink">
      {lower ? "turn" : "Turn"} {turn}
    </button>
  );
}

/** The whole call on one clock: who had the floor, and how long the caller waited each time. */
function Tape({ call, timed, slowest, failedTools }: { call: Call; timed: Timed[]; slowest?: Timed; failedTools: FailedTool[] }) {
  const tape = tapeBlocks(call);
  // A record with no timestamps at all has no clock to draw.
  if (!(tape.end_s > 0)) return null;
  const at = (s: number) => `${(s / tape.end_s) * 100}%`;
  const span = ([a, b]: [number, number]) => ({ left: at(a), width: at(b - a) });
  const waits = timed.filter((x) => x.t.user_end_s != null && x.t.agent_start_s != null);
  const centres = waits.map((x) => (x.t.user_end_s! + x.t.agent_start_s!) / 2 / tape.end_s);
  const labelled = spacedLabels(centres, slowest ? waits.indexOf(slowest) : -1, 0.07);
  const { step_ms } = timeAxis(tape.end_s * 1000, 10);
  const ticks = Array.from({ length: Math.floor((tape.end_s * 1000) / step_ms) + 1 }, (_, i) => (i * step_ms) / 1000);

  return (
    <section className="mt-7" aria-label="The whole call on one clock">
      <h2 className="text-base font-semibold">The whole call</h2>
      <p className="mt-0.5 max-w-[75ch] text-xs text-ink-3">
        Who had the floor, second by second. A marked gap is a reply: the caller stopped and waited that long for audio.
      </p>
      <div className="relative mt-10 ml-14 h-19 md:ml-16">
        <div className="absolute inset-x-0 top-0 h-6 rounded bg-lane">
          <span className="absolute -left-14 text-xs leading-6 text-ink-3 md:-left-16">Caller</span>
          {tape.caller.map((b) => <b key={b.turn} style={span(b.span)} title={`Caller, turn ${b.turn}`} className="absolute inset-y-0 min-w-0.5 rounded-xs bg-caller" />)}
        </div>
        <div className="absolute inset-x-0 top-7.5 h-6 rounded bg-lane">
          <span className="absolute -left-14 text-xs leading-6 text-ink-3 md:-left-16">Agent</span>
          {tape.speaking.map((s, i) => <b key={`s${i}`} style={span(s)} title="Agent speaking" className="absolute inset-y-0 min-w-0.5 rounded-xs bg-voice" />)}
          {tape.thinking.map((s, i) => <b key={`t${i}`} style={span(s)} title="Agent thinking" className="absolute inset-y-2.25 min-w-0.5 rounded-xs bg-llm" />)}
        </div>
        {waits.map((x, i) => {
          const max = x === slowest;
          return (
            <div key={x.t.index} style={span([x.t.user_end_s!, x.t.agent_start_s!])}
              className={`absolute -top-1.5 h-15 border-x bg-ink/5 ${max ? "border-ink" : "border-ink-3"}`}>
              {labelled.has(i) && (
                <button type="button" onClick={() => toTurn(x.t.index)} title={`Turn ${x.t.index}: caller stopped, agent audio started`}
                  className={`absolute -top-7 left-1/2 -translate-x-1/2 px-1 py-1.5 font-mono text-xs leading-none whitespace-nowrap transition-colors duration-150 hover:text-ink ${max ? "font-medium text-ink" : "text-ink-2 max-md:hidden"}`}>
                  {secondsValue(x.w!.total_ms!)} s
                </button>
              )}
            </div>
          );
        })}
        {failedTools.filter((x) => x.tool.start_s != null).map((x, i) => (
          <div key={i} style={{ left: at(x.tool.start_s!) }} title={`${x.tool.name} failed`} className="absolute top-7.5 grid h-6 w-0 place-items-center">
            <span className="rounded-full bg-bg p-0.5"><ResultMark kind="fail" size={14} /></span>
          </div>
        ))}
        <div className="absolute inset-x-0 top-15 h-4 border-t border-line font-mono text-xs leading-none text-ink-3" aria-hidden="true">
          {ticks.map((s, i) => (
            <span key={s} style={{ left: at(s) }} className="absolute top-0">
              <i className="absolute left-0 h-1 border-l border-line" />
              <span className={`absolute top-1.5 whitespace-nowrap ${i === 0 ? "" : "-translate-x-1/2"}`}>{s}{i === 0 && " s"}</span>
            </span>
          ))}
        </div>
      </div>
      <ul className="mt-3.5 ml-14 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-ink-2 md:ml-16" aria-label="What the blocks mean">
        <li className="flex items-center gap-1.5"><i className="h-2 w-3 rounded-xs bg-caller" />Caller speaking</li>
        <li className="flex items-center gap-1.5"><i className="h-2 w-3 rounded-xs bg-voice" />Agent speaking</li>
        <li className="flex items-center gap-1.5"><i className="h-1 w-3 rounded-xs bg-llm" />Agent thinking</li>
        {failedTools.length > 0 && <li className="flex items-center gap-1.5"><ResultMark kind="fail" />Tool call failed</li>}
      </ul>
    </section>
  );
}

function TurnRow({ turn, w, axis }: { turn: Turn; w: Waterfall | null; axis: { max_ms: number; ticks_ms: number[] } }) {
  const part = w && longestPart(w);
  return (
    <article id={`turn-${turn.index}`} className="grid scroll-mt-3 gap-x-12 gap-y-5 border-t border-line py-5.5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="max-w-[62ch]">
        <h3 className="font-semibold">{turn.user_text ? `Turn ${turn.index}` : "Greeting"}</h3>
        {turn.user_text && (
          <div className="mt-2">
            <div className="text-xs text-ink-3">Caller</div>
            <p className="whitespace-pre-line text-ink-2">{turn.user_text.trim()}</p>
          </div>
        )}
        <div className="mt-2">
          <div className="text-xs text-ink-3">Agent{turn.interrupted && ", interrupted by the caller"}</div>
          <p className={turn.agent_text ? "" : "text-ink-3"}>{turn.agent_text?.replace(/\s+/g, " ").trim() ?? "No reply was spoken."}</p>
        </div>
      </div>
      <div className="min-w-0">
        {!w ? (
          <p className="text-xs text-ink-3">
            {turn.agent_start_s != null ? `Spoken ${turn.agent_start_s.toFixed(1)} s into the call. ` : ""}There is no caller turn to time it from
            {turn.stages.tts_ttfb_ms != null && `; speech took ${msText(turn.stages.tts_ttfb_ms)} to first audio`}.
          </p>
        ) : (
          <figure>
            <figcaption className="flex flex-wrap items-baseline gap-x-2.5">
              {w.total_ms != null
                ? <>
                    <span className="font-mono text-xl">{secondsValue(w.total_ms)}<span className="ml-1 text-sm text-ink-2">s</span></span>
                    <span className="text-xs text-ink-3">from the caller stopping to first audio{part && <>. Longest part: {part.label}, {msText(part.ms)}</>}.</span>
                  </>
                : <span className="font-semibold text-fail">The agent never started a reply</span>}
            </figcaption>
            <ReplyChart w={w} axis={axis} />
          </figure>
        )}
        {turn.tools.map((x, i) => (
          <div key={i} className="mt-3 rounded-md bg-raised px-3 py-2.5 font-mono text-xs break-all xl:ml-26">
            <span className="text-ink">{x.name}</span> <span className="text-ink-2">{JSON.stringify(x.args)}</span>
            {x.error
              ? <div className="mt-1 text-fail">failed: {x.error}</div>
              : <div className="mt-1 text-ink-2">returned {JSON.stringify(x.output)}</div>}
          </div>
        ))}
        {turn.errors.map((e, i) => (
          <p key={i} className="mt-3 text-fail xl:ml-26">{e.source} error: <span className="font-mono text-xs break-all">{e.message}</span></p>
        ))}
      </div>
    </article>
  );
}

/** One reply as rows on the shared clock, with a line where the caller first heard audio. */
function ReplyChart({ w, axis }: { w: Waterfall; axis: { max_ms: number; ticks_ms: number[] } }) {
  const { lanes, after } = replyLanes(w);
  const at = (ms: number) => `${Math.min(100, Math.max(0, (ms / axis.max_ms) * 100))}%`;
  return (
    <>
      <div className="relative mt-7 pr-18 pl-26">
        <div className="relative pb-5">
          <div className="pointer-events-none absolute inset-x-0 -top-4.5 bottom-0" aria-hidden="true">
            {axis.ticks_ms.map((t) => (
              <span key={t} style={{ left: at(t) }} className="absolute inset-y-0 border-l border-line">
                <span className="absolute -top-0.5 left-1 font-mono text-xs leading-none whitespace-nowrap text-ink-3">{t === 0 ? "0" : `${t / 1000} s`}</span>
              </span>
            ))}
          </div>
          {w.total_ms != null && (
            <div style={{ left: at(w.total_ms) }} className="absolute top-0 bottom-0 z-10 w-0.5 -translate-x-px bg-voice">
              <span className="absolute bottom-0 left-2 text-xs leading-none font-medium whitespace-nowrap text-voice">first audio</span>
            </div>
          )}
          {lanes.map((lane) => {
            const last = lane.segments[lane.segments.length - 1];
            return (
              <div key={lane.kind} className="relative h-5.5">
                <span title={lane.label} className="absolute -left-26 w-24 truncate text-xs leading-5.5 text-ink-2">{lane.label}</span>
                {lane.segments.map((s, i) => (
                  <b key={i} style={{ left: at(s.start_ms), width: `max(3px, ${at(s.ms)})` }}
                    className={`absolute top-1.25 h-3 rounded-xs ${s.failed ? "bg-fail" : STAGE_BG[s.kind]}`} />
                ))}
                <span style={{ left: at(last.start_ms + last.ms) }}
                  className={`absolute top-0.5 z-20 ml-1.5 bg-bg px-1 font-mono text-xs leading-4.5 whitespace-nowrap ${lane.failed ? "text-fail" : "text-ink-2"}`}>
                  {lane.segments.map((s) => msText(s.ms)).join(" + ")}{lane.failed && ", failed"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {after.length > 0 && (
        <p className="mt-1.5 pl-26 text-xs text-ink-3">
          After audio started: {after.map((s) => `${s.label} ${msText(s.ms)}, at ${(s.start_ms / 1000).toFixed(1)} s`).join("; ")}.
        </p>
      )}
      {w.missing.length > 0 && <p className="mt-1.5 pl-26 text-xs text-ink-3">Not reported for this reply: {w.missing.join(", ")}.</p>}
    </>
  );
}
