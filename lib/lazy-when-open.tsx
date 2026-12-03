"use client";

import { Component, lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react";

/**
 * A modal, dialog or lightbox whose code loads the first time it opens, not with the page.
 * Until then it renders nothing; once opened it stays mounted, so closing animations and its
 * state work as before. `preload()` fetches the code early (on idle, or on hover).
 *
 * If the code can't be downloaded (offline), the modal stays closed instead of taking the page
 * down, and the next open tries again.
 *
 * `preloadOnIdle`: fetch the code once the page is idle, for something nearly every visit opens
 * (the first click then doesn't wait for a download).
 */
export function lazyWhenOpen<P extends object>(
  load: () => Promise<ComponentType<P>>,
  isOpen: (props: P) => boolean,
  name: string,
  options: { preloadOnIdle?: boolean } = {}
) {
  let pending: Promise<ComponentType<P>> | null = null;
  const fetchCode = () => {
    pending ??= load().catch((err) => {
      pending = null; // the next open retries
      throw err;
    });
    return pending;
  };
  const makeLazy = () => lazy(async () => ({ default: await fetchCode() }));
  let Lazy = makeLazy();

  function LazyWhenOpen(props: P) {
    const open = isOpen(props);
    const [mounted, setMounted] = useState(open);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (options.preloadOnIdle) return preloadWhenIdle(() => void fetchCode().catch(() => undefined));
    }, []);
    // Opening after a failed download: start over with a fresh loader.
    if (open && failed) {
      Lazy = makeLazy();
      setFailed(false);
      setAttempt((n) => n + 1);
    }
    if (open && !mounted) setMounted(true);
    if (!mounted || failed) return null;

    return (
      <LoadBoundary key={attempt} onError={() => setFailed(true)}>
        <Suspense fallback={null}>
          <Lazy {...props} />
        </Suspense>
      </LoadBoundary>
    );
  }
  LazyWhenOpen.displayName = `LazyWhenOpen(${name})`;
  LazyWhenOpen.preload = () => {
    void fetchCode().catch(() => undefined);
  };
  return LazyWhenOpen;
}

/** Catches a failed code download and renders nothing in its place. */
class LoadBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Runs `preload` once the browser is idle after the page has loaded. */
export function preloadWhenIdle(preload: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let idleId: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (w.requestIdleCallback) idleId = w.requestIdleCallback(preload, { timeout: 5000 });
    else timer = setTimeout(preload, 2000);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    window.removeEventListener("load", schedule);
    if (idleId !== undefined) w.cancelIdleCallback?.(idleId);
    if (timer) clearTimeout(timer);
  };
}
