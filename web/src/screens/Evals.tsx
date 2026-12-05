import { useEffect, useState } from "react";
import { clock, useJson } from "../lib/api";
import { cellResults, cellSummary, firstMiss, markKind, type MarkKind } from "../lib/evals";
import type { EvalResult, EvalRun, Skipped } from "../lib/types";
import { LoadError, Loading, ResultMark, SkippedFiles, Verdict } from "./parts";

interface Props { runId?: string; version: number; onRead: (d: Date) => void }

const WORD: Record<MarkKind, string> = { pass: "passed", fail: "failed", error: "the judge could not answer" };

export function EvalsScreen({ runId, version, onRead }: Props) {
  const [retry, setRetry] = useState(0);
  const { data, error, loading, readAt } = useJson<{ runs: EvalRun[]; skipped: Skipped[] }>("/api/evals", version + retry);
  useEffect(() => { if (readAt) onRead(readAt); }, [readAt, onRead]);

  if (error && !data) return <LoadError what="eval runs" error={error} retry={() => setRetry((n) => n + 1)} />;
  if (loading && !data) return <Loading what="eval runs" />;
  const runs = data?.runs ?? [];
  if (!runs.length) {
    return (
      <div className="px-4 py-7 md:px-10">
        <SkippedFiles skipped={data?.skipped ?? []} />
        <h1 className="text-xl font-semibold">No eval runs yet</h1>
        <p className="mt-2 max-w-[70ch] text-ink-2">
          An eval run places real calls for every scenario and agent version, with a simulated caller, then has a judge
          model grade each call against the scenario's rubric. Start one with{" "}
          <span className="font-mono text-xs">scripts/services.sh caller</span> and{" "}
          <span className="font-mono text-xs">cd agent && uv run evals.py --repeat 3</span>.
        </p>
      </div>
    );
  }
  const run = runs.find((r) => r.id === runId) ?? runs[0];
  return (
    <div className="md:min-h-0 md:flex-1 md:overflow-y-auto">
      <div className="max-w-7xl px-4 pt-5 pb-16 md:px-10 md:pt-7">
        <SkippedFiles skipped={data?.skipped ?? []} />
        <RunView run={run} runs={runs} />
      </div>
    </div>
  );
}

function RunView({ run, runs }: { run: EvalRun; runs: EvalRun[] }) {
  const cell = (s: string, v: string) => cellResults(run.results, s, v);
  const repeat = run.repeat ?? 1;
  const expected = run.scenarios.length * run.versions.length * repeat;
  // Room for one mark per call plus the "k of n" beside them.
  const versionCol = Math.max(136, repeat * 22 + 92);
  return (
    <article>
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-3">
        <h1 className="text-xl font-semibold">Which agent version handles each scenario</h1>
        {runs.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-ink-3">
            Run
            <select value={run.id} onChange={(e) => { location.hash = `#/evals/${e.target.value}`; }}
              className="rounded-md border border-line bg-bg px-2 py-1.5 font-mono text-sm text-ink transition-colors duration-150 hover:border-ink-3">
              {runs.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="mt-2 max-w-[75ch] text-ink-2">
        {run.versions.map((v, i) => {
          const rs = run.results.filter((r) => r.version === v);
          return (
            <span key={v}>
              {i > 0 && ", "}{v} passed <span className="font-semibold text-ink">{rs.filter((r) => r.pass).length} of {rs.length}</span>
            </span>
          );
        })}. {repeat > 1
          ? `Each scenario was called ${repeat} times per version; one mark is one call. `
          : "One call per scenario and version: a single result is an anecdote, not a rate. "}
        A call passes only when the judge passes every criterion under it; a judge that could not answer is an error, not a pass.
      </p>
      <p className="mt-2 max-w-[75ch] text-xs text-ink-3">
        Run <span className="font-mono">{run.id}</span>, started <span className="font-mono">{clock(run.started_at)}</span>{run.finished_at
          ? <>, finished <span className="font-mono">{clock(run.finished_at)}</span></>
          : <>. <span className="font-semibold text-warn">Not finished:</span> {run.results.length} of {expected} calls so far</>}{run.load_avg_start != null && <>, machine load {run.load_avg_start} at the start</>}.{run.note && <> {run.note}</>}
      </p>

      <ul className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-ink-2" aria-label="What the marks mean">
        <li className="flex items-center gap-1.5"><ResultMark kind="pass" />passed</li>
        <li className="flex items-center gap-1.5"><ResultMark kind="fail" />failed</li>
        <li className="flex items-center gap-1.5"><ResultMark kind="error" />the judge could not answer</li>
      </ul>

      <div className="max-md:-mx-4 max-md:overflow-x-auto max-md:px-4">
        <table className="mt-2.5 w-full min-w-190 table-fixed border-collapse text-left">
          <colgroup>
            <col className="w-[36%]" />
            {run.versions.map((v) => <col key={v} style={{ width: versionCol }} />)}
            <col />
          </colgroup>
          <thead>
            <tr>
              <Th>Scenario and its criteria</Th>
              {run.versions.map((v) => <Th key={v}>Agent {v}{repeat > 1 && `, calls 1 to ${repeat}`}</Th>)}
              <Th>First miss, in the judge's words</Th>
            </tr>
          </thead>
          <tbody>
            {run.scenarios.map((s) => (
              <ScenarioRows key={s.id} run={run} scenario={s} cell={(v) => cell(s.id, v)} repeat={repeat} />
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th scope="col" className="border-b border-line bg-bg py-2 pr-4 text-xs font-normal text-ink-3 md:sticky md:top-0 md:z-10">{children}</th>;
}

function ScenarioRows({ run, scenario: s, cell, repeat }: {
  run: EvalRun; scenario: EvalRun["scenarios"][number]; cell: (v: string) => EvalResult[]; repeat: number;
}) {
  const judgeErrors = run.versions.flatMap((v) => cell(v).filter((r) => r.error).map((r) => ({ v, r })));
  return (
    <>
      <tr>
        <th scope="row" className="border-b border-line-2 pt-6.5 pr-4 pb-3 align-bottom font-normal">
          <div className="text-base font-semibold">{s.title}</div>
          {s.fault && <div className="text-xs text-ink-3">seeded fault: <span className="font-mono">{s.fault}</span></div>}
        </th>
        {run.versions.map((v) => {
          const c = cell(v);
          const sum = cellSummary(c);
          return (
            <td key={v} className="border-b border-line-2 pt-6.5 pr-4 pb-3 align-bottom">
              {!c.length ? <span className="text-ink-3">Not run</span> : (
                <div className="flex items-center gap-2.5">
                  <Marks items={c.map((r) => ({ r, kind: markKind(r.pass), detail: r.error ?? "" }))} size={14} />
                  {c.length === 1
                    ? <Verdict pass={c[0].pass} />
                    : <span className="whitespace-nowrap"><span className="font-mono text-base leading-none font-medium">{sum.passed}</span><span className="text-xs text-ink-3"> of {sum.calls - sum.errors}</span></span>}
                </div>
              )}
            </td>
          );
        })}
        <td className="border-b border-line-2 pt-6.5 pr-4 pb-3 align-bottom text-xs text-ink-3">
          {judgeErrors.map(({ v, r }) => (
            <p key={`${v}-${r.run ?? 1}`}>
              <span className="font-semibold text-warn">Not graded:</span> <CallRef r={r} v={v} repeat={repeat} />: <span className="font-mono break-words">{r.error}</span>
            </p>
          ))}
        </td>
      </tr>
      {s.rubric.map((text, i) => {
        const miss = firstMiss(run.results, s.id, run.versions, i);
        const missed = miss && cell(miss.version).find((r) => (r.run ?? 1) === miss.run);
        return (
          <tr key={i}>
            <td className="border-b border-line py-2.25 pr-4 align-top text-ink-2">{text}</td>
            {run.versions.map((v) => {
              const c = cell(v);
              return (
                <td key={v} className="border-b border-line py-2.25 pr-4 align-top">
                  {!c.length ? <span className="text-ink-3">Not run</span>
                    : <Marks items={c.map((r) => ({ r, kind: markKind(r.criteria[i]?.pass), detail: r.criteria[i]?.reason ?? r.error ?? "" }))} />}
                </td>
              );
            })}
            <td className="border-b border-line py-2.25 pr-4 align-top text-xs text-ink-3">
              {miss && missed && <><CallRef r={missed} v={miss.version} repeat={repeat} />: {miss.reason}</>}
            </td>
          </tr>
        );
      })}
    </>
  );
}

function CallRef({ r, v, repeat }: { r: EvalResult; v: string; repeat: number }) {
  const label = repeat > 1 ? `${v}, call ${r.run ?? 1}` : v;
  if (!r.call_id) return <span className="text-ink-2">{label}</span>;
  return (
    <a href={`#/calls/${r.call_id}`} className="inline-flex min-h-6 items-center text-ink-2 underline decoration-line-2 underline-offset-4 transition-colors duration-150 hover:text-ink">
      {label}
    </a>
  );
}

/** One mark per call, each a link to that call's recording. */
function Marks({ items, size = 10 }: { items: { r: EvalResult; kind: MarkKind; detail: string }[]; size?: 10 | 14 }) {
  return (
    <span className="inline-flex gap-1.5 align-middle">
      {items.map(({ r, kind, detail }) => {
        const label = `Call ${r.run ?? 1}: ${WORD[kind]}${detail ? `. ${detail}` : ""}`;
        const box = "-mx-1 -my-0.5 grid size-6 place-items-center rounded";
        return r.call_id
          ? <a key={r.run ?? 1} href={`#/calls/${r.call_id}`} title={label} aria-label={label} className={`${box} transition-colors duration-150 hover:bg-raised`}><ResultMark kind={kind} size={size} /></a>
          : <span key={r.run ?? 1} title={label} role="img" aria-label={label} className={box}><ResultMark kind={kind} size={size} /></span>;
      })}
    </span>
  );
}
