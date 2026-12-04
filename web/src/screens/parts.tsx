import type { Outcome, Skipped } from "../lib/types";

const OUTCOME: Record<Outcome, { word: string; cls: string }> = {
  failed: { word: "Failed", cls: "text-fail font-semibold" },
  degraded: { word: "Degraded", cls: "text-warn font-semibold" },
  completed: { word: "Completed", cls: "text-ink-2" },
  abandoned: { word: "Abandoned", cls: "text-ink-3" },
};

export function OutcomeWord({ outcome }: { outcome: Outcome }) {
  const o = OUTCOME[outcome] ?? { word: outcome, cls: "text-ink-2" };
  return <span className={o.cls}>{o.word}</span>;
}

export function Verdict({ pass }: { pass: boolean | null }) {
  if (pass === null) return <span className="font-semibold text-warn">Error</span>;
  return pass ? <span className="text-ink-2">Pass</span> : <span className="font-semibold text-fail">Fail</span>;
}

export function SkippedFiles({ skipped }: { skipped: Skipped[] }) {
  if (!skipped.length) return null;
  return (
    <div className="mx-4 my-3 rounded-md bg-raised px-3 py-2 text-sm text-ink-2">
      {skipped.length === 1 ? "1 file could not be read" : `${skipped.length} files could not be read`} and is left out:
      <ul className="mt-1 font-mono text-xs">
        {skipped.map((s) => <li key={s.file} className="break-all">{s.file}: {s.error}</li>)}
      </ul>
    </div>
  );
}

export function LoadError({ what, error, retry }: { what: string; error: string; retry: () => void }) {
  return (
    <div className="p-6">
      <h2 className="text-base font-semibold text-fail">Could not load {what}</h2>
      <p className="mt-1 max-w-[70ch] text-ink-2">{error}. Is the dev server still running from <span className="font-mono">web/</span>?</p>
      <button onClick={retry} className="mt-3 rounded border border-line px-3 py-1 text-ink-2 hover:text-ink">Try again</button>
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return <p className="p-6 text-ink-3">Loading {what}</p>;
}
