"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_MODE, ApiError, api, onDataChange } from "./api/client";

export interface ApiState<T> {
  data: T | undefined;
  error: ApiError | undefined;
  loading: boolean;
  reload: () => void;
  setData: (data: T) => void;
}

/**
 * Load a resource. Pass null to wait. With live: true the data refreshes when
 * another tab (or this one) changes data, so the dashboard and the status
 * history stay in step. The mock API announces every change; with the real API
 * a change made in this browser is announced to its other tabs, and the screen
 * also refreshes when it comes back into view and every 20 seconds.
 */
export function useApi<T>(path: string | null, options: { live?: boolean } = {}): ApiState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | undefined>(undefined);
  const [loading, setLoading] = useState(Boolean(path));
  const [tick, setTick] = useState(0);
  const pathRef = useRef(path);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    if (pathRef.current !== path) setData(undefined);
    pathRef.current = path;
    setLoading(true);
    setError(undefined);
    api
      .get<T>(path)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof ApiError ? e : new ApiError(0, {}));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  const live = Boolean(options.live);
  useEffect(() => {
    if (!live || API_MODE !== "live") return;
    // The real API: refresh when this tab or another one changes data, when the tab comes
    // back into view, and every 20 seconds for changes made on other computers.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setTick((t) => t + 1), 120);
    };
    const off = onDataChange(soon);
    const onVisible = () => {
      if (document.visibilityState === "visible") soon();
    };
    document.addEventListener("visibilitychange", onVisible);
    const every = setInterval(() => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    }, 20_000);
    return () => {
      off();
      clearTimeout(timer);
      clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [live]);

  useEffect(() => {
    if (!live || API_MODE !== "mock") return;
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    import("./mock/state").then((m) => {
      if (!active) return;
      unsubscribe = m.subscribeDb(() => {
        clearTimeout(timer);
        timer = setTimeout(() => setTick((t) => t + 1), 80);
      });
    });
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [live]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

/** Run a write and keep its pending and error state. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | undefined>(undefined);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setPending(true);
      setError(undefined);
      try {
        return await fn(...args);
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, {});
        setError(err);
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error, setError };
}

/** A clock that re-renders every so often, for "now" lines and relative times. */
export function useTicker(ms = 30_000): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return n;
}
