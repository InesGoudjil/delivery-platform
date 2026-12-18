"use client";

import { useSyncExternalStore } from "react";

/**
 * Notes and replies seen since this tab was loaded. Kept outside React so a list that was cached
 * before they were seen (SWR, the router's cache) doesn't show them as new again.
 */
const EMPTY: ReadonlySet<string> = new Set();
let seen: ReadonlySet<string> = EMPTY;
const listeners = new Set<() => void>();

export function addSeenNotes(ids: readonly string[]) {
  const fresh = ids.filter((id) => !seen.has(id));
  if (fresh.length === 0) return;
  seen = new Set([...seen, ...fresh]);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSeenNotes(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => seen, () => EMPTY);
}
