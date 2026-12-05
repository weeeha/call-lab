import { useEffect, useState } from "react";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  readAt: Date | null;
}

/** Reads one endpoint; `version` bumps when the user asks for a fresh read from disk. */
export function useJson<T>(url: string | null, version: number): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: !!url, readAt: null });
  useEffect(() => {
    if (!url) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(url)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.error ?? `${r.status} ${r.statusText}`);
        return body as T;
      })
      .then((data) => live && setState({ data, error: null, loading: false, readAt: new Date() }))
      .catch((e: Error) => live && setState((s) => ({ ...s, error: e.message, loading: false })));
    return () => { live = false; };
  }, [url, version]);
  return state;
}

export const secondsValue = (ms: number) => (ms / 1000).toFixed(ms < 10000 ? 2 : 1);
export const seconds = (ms: number) => `${secondsValue(ms)} s`;
export const clock = (iso: string) => iso.replace("T", " ").slice(0, 19);
export const msText = (ms: number) => `${ms.toLocaleString("en-US")} ms`;
export const shortClock = (iso: string) => `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
export const smoothScroll = (): ScrollBehavior =>
  matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
