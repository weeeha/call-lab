import type { MarkKind } from "../lib/evals";
import type { Outcome, Skipped } from "../lib/types";

const OUTCOME: Record<Outcome, { word: string; cls: string }> = {
  failed: { word: "Failed", cls: "text-fail font-semibold" },
  degraded: { word: "Degraded", cls: "text-warn font-semibold" },
  completed: { word: "Completed", cls: "text-ink-2 font-medium" },
  abandoned: { word: "Abandoned", cls: "text-ink-2 font-semibold" },
};

export function OutcomeWord({ outcome }: { outcome: Outcome }) {
  const o = OUTCOME[outcome] ?? { word: outcome, cls: "text-ink-2" };
  return <span className={o.cls}>{o.word}</span>;
}

export function Verdict({ pass }: { pass: boolean | null }) {
  if (pass === null) return <span className="font-semibold text-warn">Judge error</span>;
  return pass ? <span className="text-ink-2">Passed</span> : <span className="font-semibold text-fail">Failed</span>;
}

/** One call's result as a shape, so pass, fail and "the judge could not answer" differ without colour. */
export function ResultMark({ kind, size = 10 }: { kind: MarkKind; size?: 10 | 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" className="block">
      {kind === "pass" && <circle cx="5" cy="5" r="4.5" className="fill-ink-2" />}
      {kind === "fail" && <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" className="stroke-fail" strokeWidth="2.2" strokeLinecap="round" />}
      {kind === "error" && <rect x="1" y="4" width="8" height="2" rx="1" className="fill-warn" />}
    </svg>
  );
}

export function SkippedFiles({ skipped }: { skipped: Skipped[] }) {
  if (!skipped.length) return null;
  return (
    <div className="mx-4 my-3 rounded-md bg-raised px-3 py-2.5 text-ink-2">
      {skipped.length === 1 ? "1 file could not be read and is left out:" : `${skipped.length} files could not be read and are left out:`}
      <ul className="mt-1 font-mono text-xs">
        {skipped.map((s) => <li key={s.file} className="break-all">{s.file}: {s.error}</li>)}
      </ul>
    </div>
  );
}

export function LoadError({ what, error, retry }: { what: string; error: string; retry: () => void }) {
  return (
    <div className="px-4 py-7 md:px-10">
      <h1 className="text-xl font-semibold"><span className="text-fail">Could not load</span> {what}</h1>
      <p className="mt-2 max-w-[70ch] text-ink-2">
        The server answered: <span className="font-mono text-xs break-all">{error}</span>. Is the dev server still running from <span className="font-mono text-xs">web/</span>?
      </p>
      <button type="button" onClick={retry}
        className="mt-4 rounded-md border border-line px-3 py-1.5 font-medium text-ink transition-colors duration-150 hover:border-ink-3">
        Try again
      </button>
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return <p className="px-4 py-7 text-ink-3 md:px-10" role="status">Reading {what} from disk</p>;
}
