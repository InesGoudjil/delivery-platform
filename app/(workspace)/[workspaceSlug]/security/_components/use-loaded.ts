"use client";

import { useCallback, useEffect, useState } from "react";

/** A piece of the page that loads on its own. "error" is never shown as an empty or "off" value. */
export type Loaded<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

export interface LoadedControls<T> {
  state: Loaded<T>;
  /** Loads again, showing the placeholder. */
  retry: () => void;
  /** Loads again behind what is on screen. */
  refresh: () => void;
  update: (change: (data: T) => T) => void;
}

/** Runs `load` on mount. `load` must be stable (useCallback) and throw when it fails. */
export function useLoaded<T>(load: () => Promise<T>): LoadedControls<T> {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load()
      .then((data) => current && setState({ status: "ready", data }))
      .catch((err) => {
        console.warn("[AccountSecurity] Couldn't load a section:", err);
        // A failed refresh keeps what was already there.
        if (current) setState((previous) => (previous.status === "ready" ? previous : { status: "error" }));
      });
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const update = useCallback(
    (change: (data: T) => T) =>
      setState((previous) => (previous.status === "ready" ? { status: "ready", data: change(previous.data) } : previous)),
    []
  );

  return { state, retry, refresh, update };
}
