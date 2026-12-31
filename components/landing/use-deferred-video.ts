"use client";

import { useEffect, useState } from "react";

/** Below Tailwind's `md`: the phone layout of the landing page. */
export const PHONE_QUERY = "(max-width: 767px)";
export const DESKTOP_QUERY = "(min-width: 768px)";

/**
 * True once a looping video may load: the page has finished loading, the screen matches `query`
 * (each layout mounts only its own player, so a phone never downloads the desktop ones), and the
 * visitor hasn't asked for reduced motion.
 */
export function useDeferredVideo(query: string, idleTimeoutMs = 2000): boolean {
  const [pageReady, setPageReady] = useState(false);
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [query]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let idle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if ("requestIdleCallback" in window)
        idle = window.requestIdleCallback(() => setPageReady(true), { timeout: idleTimeoutMs });
      else timer = setTimeout(() => setPageReady(true), 250);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      window.removeEventListener("load", schedule);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [idleTimeoutMs]);

  return pageReady && matches;
}
