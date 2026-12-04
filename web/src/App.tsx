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

export function App() {
  const [section = "calls", id] = useHash();
  const [version, setVersion] = useState(0);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const tab = (name: string, label: string) => (
    <a href={`#/${name}`} aria-current={section === name ? "page" : undefined}
      className="rounded px-2 py-1 text-ink-2 hover:text-ink aria-[current=page]:bg-raised aria-[current=page]:text-ink">
      {label}
    </a>
  );
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-4 py-3 md:px-6">
        <span className="font-semibold">Call Lab</span>
        <nav className="flex gap-1">{tab("calls", "Calls")}{tab("evals", "Evals")}</nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-ink-3">
          {readAt && <span>Read from data/ at {readAt.toLocaleTimeString()}</span>}
          <button onClick={() => setVersion((v) => v + 1)}
            className="rounded border border-line px-2 py-1 text-sm text-ink-2 hover:text-ink">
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
