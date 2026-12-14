// Single supported way for web/src/ views to read JSON from /api/*.
// Keying state by `path` prevents rendering old rows under a new grouping/port (d3bdf98),
// and AbortController cancels/ignores out-of-order responses when params change fast (066b0de).
import { useEffect, useState } from "react";

export interface ApiState<T> {
  path: string;
  data: T | null;
  error: string | null;
}

/** Synchronously hide stale data the instant `path` changes, before the next effect runs. */
export function currentApiState<T>(state: ApiState<T>, path: string) {
  if (state.path !== path) return { data: null as T | null, error: null as string | null, loading: true };
  return { data: state.data, error: state.error, loading: state.data === null && state.error === null };
}

/** Start an abortable JSON fetch; ignores responses or errors once cancelled. */
export function startApiRequest<T>(path: string, onUpdate: (next: ApiState<T>) => void, fetchFn: typeof fetch = fetch): () => void {
  const ac = new AbortController();
  fetchFn(path, { signal: ac.signal })
    .then((r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r.json() as Promise<T>;
    })
    .then(
      (data) => { if (!ac.signal.aborted) onUpdate({ path, data, error: null }); },
      (e) => { if (!ac.signal.aborted) onUpdate({ path, data: null, error: String(e) }); },
    );
  return () => ac.abort();
}

export function useApi<T = any>(path: string) {
  const [state, setState] = useState<ApiState<T>>({ path, data: null, error: null });
  useEffect(() => startApiRequest<T>(path, setState), [path]);
  return currentApiState(state, path);
}
