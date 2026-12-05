import { useEffect, useState } from "react";
import { CallsScreen } from "./screens/Calls";
import { EvalsScreen } from "./screens/Evals";

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#\/?/, "").split("/").filter(Boolean);
}

/** Five bars of a level meter: the caller's in grey, the agent's in the voice colour. */
function Mark() {
  return (
    <svg width="22" height="16" viewBox="0 0 22 16" aria-hidden="true">
      <rect x="0" y="6" width="3" height="4" rx="1" className="fill-caller" />
      <rect x="5" y="2" width="3" height="12" rx="1" className="fill-caller" />
      <rect x="10" y="5" width="3" height="6" rx="1" className="fill-line" />
      <rect x="14" y="0" width="3" height="16" rx="1" className="fill-voice" />
      <rect x="19" y="4" width="3" height="8" rx="1" className="fill-voice" />
    </svg>
  );
}

export function App() {
  const [section = "calls", id] = useHash();
  const [version, setVersion] = useState(0);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const tab = (name: string, label: string) => (
    <a href={`#/${name}`} aria-current={section === name ? "page" : undefined}
      className="rounded-md px-3 py-1.5 text-ink-2 transition-colors duration-150 hover:text-ink aria-[current=page]:bg-raised aria-[current=page]:text-ink">
      {label}
    </a>
  );
  return (
    <div className="flex min-h-dvh flex-col md:h-dvh">
      <header className="flex h-13 shrink-0 items-center gap-4 border-b border-line px-4 md:gap-7 md:px-6">
        <span className="flex items-center gap-2 text-base font-semibold whitespace-nowrap"><Mark />Call Lab</span>
        <nav className="flex gap-1" aria-label="Screens">{tab("calls", "Calls")}{tab("evals", "Evals")}</nav>
        <div className="ml-auto flex items-center gap-4 text-xs text-ink-3">
          {readAt && (
            <span className="hidden sm:inline">
              Read from data/ at {readAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </span>
          )}
          <button type="button" onClick={() => setVersion((v) => v + 1)}
            className="rounded-md border border-line px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink transition-colors duration-150 hover:border-ink-3">
            Reload files
          </button>
        </div>
      </header>
      {section === "evals"
        ? <EvalsScreen runId={id} version={version} onRead={setReadAt} />
        : <CallsScreen callId={id} version={version} onRead={setReadAt} />}
    </div>
  );
}
