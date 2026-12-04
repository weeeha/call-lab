import { useEffect, useMemo, useState } from "react";
import { clock, msText, seconds, secondsValue, useJson } from "../lib/api";
import { turnSegments, type Segment, type SegmentKind, type Waterfall } from "../lib/stages";
import type { Call, CallSummary, Skipped, Turn } from "../lib/types";
import { LoadError, Loading, OutcomeWord, SkippedFiles } from "./parts";

const needsLook = (c: CallSummary) => c.outcome !== "completed" || c.errors > 0 || c.tool_errors > 0;

interface Props { callId?: string; version: number; onRead: (d: Date) => void }

export function CallsScreen({ callId, version, onRead }: Props) {
  const [retry, setRetry] = useState(0);
  const list = useJson<{ calls: CallSummary[]; skipped: Skipped[] }>("/api/calls", version + retry);
  useEffect(() => { if (list.readAt) onRead(list.readAt); }, [list.readAt, onRead]);
  const calls = list.data?.calls ?? [];
  // With nothing chosen, open the newest call that needs a look: that is why someone opened this page.
  const shown = callId ?? (calls.find(needsLook) ?? calls[0])?.id;

  if (list.error && !list.data) return <LoadError what="the call list" error={list.error} retry={() => setRetry((n) => n + 1)} />;
  if (list.loading && !list.data) return <Loading what="calls" />;
  if (!calls.length) {
    return (
      <div className="p-6">
        <SkippedFiles skipped={list.data?.skipped ?? []} />
        <h1 className="text-xl font-semibold">No calls recorded yet</h1>
        <p className="mt-2 max-w-[70ch] text-ink-2">
          Every call the agent takes is written to <span className="font-mono">data/calls/</span>. Start the stack with{" "}
          <span className="font-mono">scripts/services.sh start</span>, then place a call with{" "}
          <span className="font-mono">cd agent && uv run caller.py --script booking</span>.
        </p>
      </div>
    );
  }
  return (
    <div className="grid flex-1 md:grid-cols-[320px_1fr]">
      <div className={`border-line md:border-r ${callId ? "hidden md:block" : ""}`}>
        <SkippedFiles skipped={list.data?.skipped ?? []} />
        <CallList calls={calls} selected={shown} />
      </div>
      <div className={callId ? "" : "hidden md:block"}>
        {shown && <CallDetail id={shown} version={version} />}
      </div>
    </div>
  );
}

function CallList({ calls, selected }: { calls: CallSummary[]; selected?: string }) {
  const [onlyProblems, setOnlyProblems] = useState(false);
  const problems = calls.filter(needsLook).length;
  const rows = onlyProblems ? calls.filter(needsLook) : calls;
  const filter = (value: boolean, label: string) => (
    <button aria-pressed={onlyProblems === value} onClick={() => setOnlyProblems(value)}
      className="rounded px-2 py-1 text-sm text-ink-2 hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">
      {label}
    </button>
  );
  return (
    <section aria-label="Recorded calls">
      <div className="flex gap-1 px-4 pt-4 pb-2">
        {filter(false, `All ${calls.length}`)}
        {filter(true, `Needs a look ${problems}`)}
      </div>
      {!rows.length && <p className="px-4 py-2 text-ink-3">No call has an error, a failed tool or a bad outcome.</p>}
      <ul>
        {rows.map((c) => (
          <li key={c.id}>
            <a href={`#/calls/${c.id}`} aria-current={c.id === selected ? "page" : undefined}
              className="block px-4 py-3 hover:bg-raised/60 aria-[current=page]:bg-raised">
              <div className="flex items-baseline justify-between gap-3">
                <span>
                  <OutcomeWord outcome={c.outcome} />
                  {c.tool_errors > 0 && <span className="ml-2 text-sm text-ink-2">{c.tool_errors === 1 ? "1 tool failed" : `${c.tool_errors} tools failed`}</span>}
                </span>
                {c.slowest_reply_ms != null && (
                  <span className="font-mono text-xs text-ink-2" title="Slowest reply in the call">{seconds(c.slowest_reply_ms)}</span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-3">
                <span>{c.version}</span>
                <span>{c.scenario ? `eval ${c.scenario}` : c.source}</span>
                {c.fault && <span>fault {c.fault}</span>}
                <span>{clock(c.started_at)}</span>
              </div>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STAGE_BG: Record<SegmentKind, string> = { eot: "bg-eot", llm: "bg-llm", tool: "bg-tool", tts: "bg-tts" };

function slowestPart(w: Waterfall): Segment | undefined {
  return [...w.segments].sort((a, b) => b.ms - a.ms)[0];
}

function CallDetail({ id, version }: { id: string; version: number }) {
  const [retry, setRetry] = useState(0);
  const { data: call, error, loading } = useJson<Call>(`/api/calls/${id}`, version + retry);
  const turns = useMemo(() => (call?.turns ?? []).map((t) => ({ t, w: turnSegments(t) })), [call]);

  if (error && !call) return <LoadError what={id} error={error} retry={() => setRetry((n) => n + 1)} />;
  if (!call || (loading && call.id !== id)) return <Loading what={id} />;

  // One clock for every turn, so a slow reply is visibly longer than a quick one.
  const scale = Math.max(1, ...turns.flatMap(({ w }) => w ? [w.total_ms ?? 0, ...w.segments.map((s) => s.start_ms + s.ms)] : []));
  const timed = turns.filter((x) => x.w?.total_ms != null);
  const slowest = timed.sort((a, b) => b.w!.total_ms! - a.w!.total_ms!)[0];
  const toolErrors = call.turns.flatMap((t) => t.tools.filter((x) => x.error).map((x) => ({ turn: t.index, tool: x })));

  return (
    <article className="px-4 py-5 md:px-8">
      <a href="#/calls" className="mb-3 inline-flex min-h-8 items-center text-sm text-ink-2 hover:text-ink md:hidden">All calls</a>
      <h1 className="font-mono text-xl font-semibold break-all">{call.id}</h1>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
        <OutcomeWord outcome={call.outcome} />
        <span>Agent {call.version}</span>
        <span>{call.scenario ? `Eval scenario ${call.scenario}` : `Source ${call.source}`}</span>
        {call.fault && <span>Seeded fault {call.fault}</span>}
        <span>Started {clock(call.started_at)}</span>
        <span>{call.duration_s.toFixed(1)} s long</span>
        {call.load_avg != null && <span title="1-minute load average on this Mac when the call ended">Load {call.load_avg}</span>}
      </div>

      <section className="mt-5 rounded-md bg-raised px-4 py-3" aria-label="What to look at">
        <h2 className="text-base font-semibold">
          {call.outcome === "completed" && !toolErrors.length && !call.errors.length
            ? "No errors in this call"
            : <><OutcomeWord outcome={call.outcome} />: {problemLine(call, toolErrors.length)}</>}
        </h2>
        <ul className="mt-1 space-y-1 text-ink-2">
          {call.errors.map((e, i) => (
            <li key={`e${i}`}>
              <TurnLink turn={e.turn} /> {e.source} error at {e.t_s.toFixed(1)} s{e.recoverable ? ", recovered" : ", not recovered"}:{" "}
              <span className="font-mono text-xs break-all">{e.message}</span>
            </li>
          ))}
          {toolErrors.map(({ turn, tool }, i) => (
            <li key={`t${i}`}>
              <TurnLink turn={turn} /> <span className="font-mono text-xs">{tool.name}</span> failed:{" "}
              <span className="font-mono text-xs break-all">{tool.error}</span>
            </li>
          ))}
          {slowest && (
            <li>
              Slowest reply: <TurnLink turn={slowest.t.index} /> took {seconds(slowest.w!.total_ms!)}
              {slowestPart(slowest.w!) && <>, most of it in {slowestPart(slowest.w!)!.label} ({msText(slowestPart(slowest.w!)!.ms)})</>}.
            </li>
          )}
          {call.close?.error && <li>The session closed with an error: <span className="font-mono text-sm">{call.close.error}</span></li>}
        </ul>
      </section>

      <Legend />
      <ol className="mt-2">
        {turns.map(({ t, w }) => <TurnRow key={t.index} turn={t} w={w} scale={scale} />)}
      </ol>
      {call.close && (
        <p className="border-t border-line pt-3 text-sm text-ink-3">
          Call ended at {call.close.t_s.toFixed(1)} s: {call.close.reason.replaceAll("_", " ")}.
        </p>
      )}
    </article>
  );
}

function problemLine(call: Call, toolErrors: number): string {
  const parts = [];
  if (call.errors.length) parts.push(call.errors.length === 1 ? "1 pipeline error" : `${call.errors.length} pipeline errors`);
  if (toolErrors) parts.push(toolErrors === 1 ? "1 tool call failed" : `${toolErrors} tool calls failed`);
  if (call.outcome === "abandoned") parts.push("the caller never said anything the agent heard");
  return parts.join(", ") || "see the turns below";
}

function TurnLink({ turn }: { turn: number | null }) {
  if (turn == null) return null;
  return (
    <button onClick={() => document.getElementById(`turn-${turn}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
      className="inline-flex min-h-6 items-center text-ink underline decoration-line underline-offset-2 hover:decoration-ink">
      Turn {turn}
    </button>
  );
}

function Legend() {
  const items: [SegmentKind, string][] = [["eot", "End of turn (VAD and transcript)"], ["llm", "LLM"], ["tool", "Tool call"], ["tts", "Speech to first audio"]];
  return (
    <ul className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-label="Stage colours">
      {items.map(([k, label]) => (
        <li key={k} className="flex items-center gap-2"><span className={`inline-block size-3 rounded ${STAGE_BG[k]}`} />{label}</li>
      ))}
      <li className="flex items-center gap-2"><span className="inline-block size-3 rounded bg-fail" />Failed tool call</li>
    </ul>
  );
}

function TurnRow({ turn, w, scale }: { turn: Turn; w: Waterfall | null; scale: number }) {
  return (
    <li id={`turn-${turn.index}`} className="grid scroll-mt-4 gap-4 border-t border-line py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:gap-8">
      <div className="max-w-[70ch]">
        <div className="text-xs text-ink-3">{turn.user_text ? `Turn ${turn.index}` : "Greeting"}</div>
        {turn.user_text && (<><div className="mt-1 text-xs text-ink-3">Caller</div><p className="whitespace-pre-line">{turn.user_text.trim()}</p></>)}
        <div className="mt-2 text-xs text-ink-3">Agent{turn.interrupted && ", interrupted by the caller"}</div>
        <p className={turn.agent_text ? "" : "text-ink-3"}>{turn.agent_text ?? "No reply was spoken."}</p>
      </div>
      <div>
        {w ? <Bar w={w} scale={scale} /> : (
          <p className="text-sm text-ink-3">
            Greeting{turn.agent_start_s != null && `, spoken ${turn.agent_start_s.toFixed(1)} s into the call`}. There is no caller turn to time it from.
          </p>
        )}
        {turn.tools.map((x, i) => (
          <div key={i} className="mt-2 rounded bg-raised px-3 py-2 font-mono text-xs leading-normal break-all">
            <span className="text-ink">{x.name}</span> <span className="text-ink-2">{JSON.stringify(x.args)}</span>
            {x.error
              ? <div className="mt-1 text-fail">failed: {x.error}</div>
              : <div className="mt-1 text-ink-2">returned {JSON.stringify(x.output)}</div>}
          </div>
        ))}
        {turn.errors.map((e, i) => (
          <p key={i} className="mt-2 text-sm text-fail">{e.source} error: <span className="font-mono break-all">{e.message}</span></p>
        ))}
      </div>
    </li>
  );
}

function Bar({ w, scale }: { w: Waterfall; scale: number }) {
  const pct = (v: number) => `${(100 * v) / scale}%`;
  return (
    <figure>
      <figcaption className="text-sm text-ink-2">
        {w.total_ms != null ? <>Reply started <span className="font-mono text-ink">{secondsValue(w.total_ms)}</span> s after the caller stopped</> : "The agent never started a reply"}
      </figcaption>
      <div className="relative mt-2 h-5 rounded bg-raised" role="img"
        aria-label={w.segments.map((s) => `${s.label} ${s.ms} ms`).join(", ")}>
        {w.segments.map((s, i) => (
          <div key={i} title={`${s.label}: ${msText(s.ms)}`}
            className={`absolute inset-y-0 rounded ${s.failed ? "bg-fail" : STAGE_BG[s.kind]}`}
            style={{ left: pct(s.start_ms), width: `max(2px, ${pct(s.ms)})` }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-ink-2">
        {w.segments.map((s, i) => (
          <li key={i} className={s.failed ? "text-fail" : ""}>{s.label} {msText(s.ms)}{s.failed && ", failed"}</li>
        ))}
        {w.missing.length > 0 && <li className="text-ink-3">not reported: {w.missing.join(", ")}</li>}
      </ul>
    </figure>
  );
}
