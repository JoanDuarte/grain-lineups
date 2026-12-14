import { useEffect, useState } from "react";

export interface ApiState<T> {
  path: string;
  data: T | null;
  error: string | null;
}

export function currentApiState<T>(state: ApiState<T>, path: string) {
  if (state.path !== path) return { data: null as T | null, error: null as string | null, loading: true };
  return { data: state.data, error: state.error, loading: state.data === null && state.error === null };
}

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
