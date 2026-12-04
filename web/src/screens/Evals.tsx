import { useEffect, useState, type CSSProperties } from "react";
import { clock, useJson } from "../lib/api";
import type { EvalResult, EvalRun, Skipped } from "../lib/types";
import { LoadError, Loading, SkippedFiles, Verdict } from "./parts";

interface Props { runId?: string; version: number; onRead: (d: Date) => void }

export function EvalsScreen({ runId, version, onRead }: Props) {
  const [retry, setRetry] = useState(0);
  const { data, error, loading, readAt } = useJson<{ runs: EvalRun[]; skipped: Skipped[] }>("/api/evals", version + retry);
  useEffect(() => { if (readAt) onRead(readAt); }, [readAt, onRead]);

  if (error && !data) return <LoadError what="eval runs" error={error} retry={() => setRetry((n) => n + 1)} />;
  if (loading && !data) return <Loading what="eval runs" />;
  const runs = data?.runs ?? [];
  if (!runs.length) {
    return (
      <div className="p-6">
        <SkippedFiles skipped={data?.skipped ?? []} />
        <h1 className="text-xl font-semibold">No eval runs yet</h1>
        <p className="mt-2 max-w-[70ch] text-ink-2">
          An eval run places one real call per scenario and agent version, with a simulated caller, then has a judge
          model grade each call against the scenario's rubric. Start one with{" "}
          <span className="font-mono">scripts/services.sh caller</span> and <span className="font-mono">cd agent && uv run evals.py</span>.
        </p>
      </div>
    );
  }
  const run = runs.find((r) => r.id === runId) ?? runs[0];
  return (
    <div className="px-4 py-5 md:px-8">
      <SkippedFiles skipped={data?.skipped ?? []} />
      {runs.length > 1 && (
        <label className="mb-4 flex items-center gap-2 text-sm text-ink-2">
          Run
          <select value={run.id} onChange={(e) => { location.hash = `#/evals/${e.target.value}`; }}
            className="rounded border border-line bg-bg px-2 py-1 font-mono text-ink">
            {runs.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
          </select>
        </label>
      )}
      <RunView run={run} />
    </div>
  );
}

function RunView({ run }: { run: EvalRun }) {
  const result = (s: string, v: string) => run.results.find((r) => r.scenario === s && r.version === v);
  const expected = run.scenarios.length * run.versions.length;
  return (
    <article>
      <h1 className="text-xl font-semibold">Which agent version handles each scenario</h1>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
        <span className="font-mono">{run.id}</span>
        <span>Started {clock(run.started_at)}</span>
        {run.finished_at
          ? <span>Finished {clock(run.finished_at)}</span>
          : <span className="text-warn">Not finished: {run.results.length} of {expected} calls so far</span>}
        {run.load_avg_start != null && <span>Load {run.load_avg_start} at start</span>}
      </div>
      <p className="mt-3 max-w-[75ch] text-ink-2">
        {run.versions.map((v) => {
          const rs = run.results.filter((r) => r.version === v);
          return `${v} passed ${rs.filter((r) => r.pass).length} of ${rs.length}`;
        }).join(", ")}. A scenario passes only when the judge passes every one of its criteria; a judge that could not
        answer is an error, not a pass.
      </p>

      <table className="mt-5 w-full max-w-3xl text-left">
        <thead className="text-sm text-ink-3">
          <tr className="border-b border-line">
            <th className="py-2 pr-4 font-normal">Scenario</th>
            {run.versions.map((v) => <th key={v} className="py-2 pr-4 font-normal">Agent {v}</th>)}
          </tr>
        </thead>
        <tbody>
          {run.scenarios.map((s) => (
            <tr key={s.id} className="border-b border-line">
              <td className="py-2 pr-4"><a href={`#/evals/${run.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`sc-${s.id}`)?.scrollIntoView({ behavior: "smooth" }); }}
                className="underline decoration-line underline-offset-2 hover:decoration-ink">{s.title}</a></td>
              {run.versions.map((v) => {
                const r = result(s.id, v);
                return (
                  <td key={v} className="py-2 pr-4">
                    {r ? <><Verdict pass={r.pass} /> <span className="text-xs text-ink-3">{tally(r)}</span></> : <span className="text-ink-3">Not run</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {run.scenarios.map((s) => (
        <section key={s.id} id={`sc-${s.id}`} className="mt-10 scroll-mt-4">
          <h2 className="text-base font-semibold">{s.title}</h2>
          {s.fault && <p className="text-sm text-ink-2">Seeded fault for this scenario: <span className="font-mono">{s.fault}</span></p>}
          <div className="mt-3 grid gap-x-6 gap-y-1 md:grid-cols-(--cols)"
            style={{ "--cols": `repeat(${run.versions.length + 1}, minmax(0, 1fr))` } as CSSProperties}>
            <div className="hidden text-sm text-ink-3 md:block">Criterion</div>
            {run.versions.map((v) => {
              const r = result(s.id, v);
              return (
                <div key={v} className="hidden text-sm text-ink-3 md:block">
                  Agent {v}{r?.call_id && <> <a href={`#/calls/${r.call_id}`} className="text-ink-2 underline decoration-line underline-offset-2 hover:text-ink">open call</a></>}
                </div>
              );
            })}
            {s.rubric.map((text, i) => (
              <Row key={i} text={text} cells={run.versions.map((v) => ({ v, r: result(s.id, v), i }))} />
            ))}
          </div>
          {run.versions.map((v) => {
            const r = result(s.id, v);
            if (!r?.error) return null;
            return <p key={v} className="mt-2 text-sm text-warn">Agent {v}: <span className="font-mono break-all">{r.error}</span></p>;
          })}
        </section>
      ))}
    </article>
  );
}

function tally(r: EvalResult) {
  if (!r.criteria.length) return "";
  return `${r.criteria.filter((c) => c.pass).length} of ${r.criteria.length}`;
}

function Row({ text, cells }: { text: string; cells: { v: string; r?: EvalResult; i: number }[] }) {
  return (
    <>
      <p className="mt-3 border-t border-line pt-3 md:mt-0">{text}</p>
      {cells.map(({ v, r, i }) => {
        const c = r?.criteria[i];
        return (
          <div key={v} className="md:border-t md:border-line md:pt-3">
            <span className="text-xs text-ink-3 md:hidden">Agent {v}: </span>
            {c ? <><Verdict pass={c.pass} /> <span className="text-sm text-ink-2">{c.reason}</span></>
              : <span className="text-sm text-ink-3">{r ? "Not graded" : "Not run"}</span>}
          </div>
        );
      })}
    </>
  );
}
