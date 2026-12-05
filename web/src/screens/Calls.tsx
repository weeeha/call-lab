import { useEffect, useMemo, useRef, useState } from "react";
import { secondsValue, shortClock, useJson } from "../lib/api";
import { timeAxis } from "../lib/tape";
import type { CallSummary, Skipped } from "../lib/types";
import { CallDetail } from "./CallDetail";
import { LoadError, Loading, OutcomeWord, SkippedFiles } from "./parts";

const needsLook = (c: CallSummary) => c.outcome !== "completed" || c.errors > 0 || c.tool_errors > 0;

interface Props { callId?: string; version: number; onRead: (d: Date) => void }
interface CallsData { calls: CallSummary[]; skipped: Skipped[]; scenarios?: Record<string, string> }

export function CallsScreen({ callId, version, onRead }: Props) {
  const [retry, setRetry] = useState(0);
  const list = useJson<CallsData>("/api/calls", version + retry);
  useEffect(() => { if (list.readAt) onRead(list.readAt); }, [list.readAt, onRead]);
  const calls = list.data?.calls ?? [];
  // With nothing chosen, open the newest call that needs a look: that is why someone opened this page.
  const shown = callId ?? (calls.find(needsLook) ?? calls[0])?.id;

  if (list.error && !list.data) return <LoadError what="the call list" error={list.error} retry={() => setRetry((n) => n + 1)} />;
  if (list.loading && !list.data) return <Loading what="calls" />;
  if (!calls.length) {
    return (
      <div className="px-4 py-7 md:px-10">
        <SkippedFiles skipped={list.data?.skipped ?? []} />
        <h1 className="text-xl font-semibold">No calls recorded yet</h1>
        <p className="mt-2 max-w-[70ch] text-ink-2">
          Every call the agent takes is written to <span className="font-mono text-xs">data/calls/</span>. Start the stack with{" "}
          <span className="font-mono text-xs">scripts/services.sh start</span>, then place a call with{" "}
          <span className="font-mono text-xs">cd agent && uv run caller.py --script booking</span>.
        </p>
      </div>
    );
  }
  return (
    <div className="md:grid md:min-h-0 md:flex-1 md:grid-cols-[344px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
      <aside aria-label="Recorded calls" className={`border-line md:overflow-y-auto md:border-r ${callId ? "hidden md:block" : ""}`}>
        <SkippedFiles skipped={list.data?.skipped ?? []} />
        <CallList calls={calls} selected={shown} />
      </aside>
      <div className={callId ? "md:min-h-0" : "hidden md:block md:min-h-0"}>
        {shown && <CallDetail id={shown} version={version} scenarios={list.data?.scenarios ?? {}} />}
      </div>
    </div>
  );
}

function CallList({ calls, selected }: { calls: CallSummary[]; selected?: string }) {
  const [onlyProblems, setOnlyProblems] = useState(false);
  const problems = calls.filter(needsLook).length;
  const rows = onlyProblems ? calls.filter(needsLook) : calls;
  // One scale for every row, so a slow call's ticks sit visibly further right than a quick call's.
  const axis = useMemo(() => timeAxis(Math.max(0, ...calls.flatMap((c) => c.replies_ms ?? [])), 4), [calls]);
  const filter = (value: boolean, label: string) => (
    <button type="button" aria-pressed={onlyProblems === value} onClick={() => setOnlyProblems(value)}
      className="rounded-md px-2.5 py-1.5 text-ink-2 transition-colors duration-150 hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">
      {label}
    </button>
  );
  return (
    <>
      <div className="sticky top-0 z-10 border-b border-line bg-bg px-4 pt-3">
        <div className="flex gap-1">
          {filter(false, `All ${calls.length}`)}
          {filter(true, `Needs a look ${problems}`)}
        </div>
        <p className="mt-2.5 text-xs text-ink-3">One tick per reply: seconds the caller waited.</p>
        <div className="relative mt-0.5 h-5 font-mono text-xs leading-none whitespace-nowrap text-ink-3" aria-hidden="true">
          {axis.ticks_ms.map((t, i) => (
            <span key={t} style={{ left: `${(t / axis.max_ms) * 100}%` }}
              className={`absolute bottom-1.5 ${i === 0 ? "" : i === axis.ticks_ms.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`}>
              {t / 1000}{i === axis.ticks_ms.length - 1 && " s"}
            </span>
          ))}
        </div>
      </div>
      {!rows.length && <p className="px-4 py-3 text-ink-3">No call has an error, a failed tool or a bad outcome.</p>}
      <ul>
        {rows.map((c) => <li key={c.id}><CallRow c={c} current={c.id === selected} max_ms={axis.max_ms} /></li>)}
      </ul>
    </>
  );
}

function CallRow({ c, current, max_ms }: { c: CallSummary; current: boolean; max_ms: number }) {
  const why = c.tool_errors ? (c.tool_errors === 1 ? "1 tool call failed" : `${c.tool_errors} tool calls failed`)
    : c.errors ? (c.errors === 1 ? "1 pipeline error" : `${c.errors} pipeline errors`) : "";
  const replies = c.replies_ms ?? [];
  const slowestAt = c.slowest_reply_ms == null ? -1 : replies.indexOf(c.slowest_reply_ms);
  // A call opened from an eval mark can be far down the list: bring its row into the list pane.
  const row = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (current && matchMedia("(min-width: 768px)").matches) row.current?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <a ref={row} href={`#/calls/${c.id}`} aria-current={current ? "page" : undefined}
      className="group grid scroll-mt-24 grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b border-line px-4 pt-3 pb-2.5 transition-colors duration-150 hover:bg-hover md:aria-[current=page]:bg-raised">
      <div className="truncate">
        <OutcomeWord outcome={c.outcome} />
        {why && <span className="ml-1.5 text-ink-2">{why}</span>}
      </div>
      <div className="text-right font-mono text-base font-medium" title="Slowest reply in the call">
        {c.slowest_reply_ms != null
          ? <>{secondsValue(c.slowest_reply_ms)} <span className="text-xs font-normal text-ink-3">s</span></>
          : <span className="text-xs font-normal text-ink-3">no reply</span>}
      </div>
      <div className="flex gap-2.5 truncate text-xs text-ink-3" title={[c.scenario ?? c.source, c.version, c.fault && `fault ${c.fault}`].filter(Boolean).join(", ")}>
        <span>{c.scenario ?? c.source}</span>
        <span>{c.version}</span>
        {c.fault && <span>fault {c.fault}</span>}
      </div>
      <div className="text-right font-mono text-xs text-ink-3">{shortClock(c.started_at)}</div>
      <div className="relative col-span-2 mt-2 h-3 border-b border-line md:group-aria-[current=page]:border-line-2"
        title="Each tick is one reply; the tall one is the slowest">
        {replies.map((ms, i) => (
          <i key={i} style={{ left: `calc(${Math.min(100, (ms / max_ms) * 100)}% - 1px)` }}
            className={`absolute bottom-0 w-0.5 ${i === slowestAt ? "h-3 bg-ink" : "h-1.75 bg-ink-3"}`} />
        ))}
      </div>
    </a>
  );
}
