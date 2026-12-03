import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";
import { friendlyError } from "@/lib/errors";

export interface AsyncState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
  setData: (value: T) => void;
}

/** Runs an async loader on mount and whenever deps change; ignores stale responses. */
export function useAsync<T>(loader: () => Promise<T>, deps: DependencyList): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    loader()
      .then((value) => {
        if (id === seq.current) setData(value);
      })
      .catch((err: unknown) => {
        if (id === seq.current) {
          setError(err instanceof Error ? err.message : friendlyError(err));
          window.ck?.app.log("warn", `load failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
      .finally(() => {
        if (id === seq.current) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

export function useDebounced<T>(value: T, delay = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

/** Guards an async action against double clicks / double Enter. */
export function useSubmit<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      if (busyRef.current) return undefined;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        return await fn(...args);
      } catch (err) {
        const message = err instanceof Error ? err.message : friendlyError(err);
        setError(message);
        window.ck?.app.log("warn", `action failed: ${message}`);
        return undefined;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [fn],
  );
  return { run, busy, error, setError };
}
