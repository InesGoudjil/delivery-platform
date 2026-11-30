"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { saveViewMode, type ViewMode, type ViewPreferences, type ViewScreen } from "@/lib/view-preferences";

interface ViewPreferencesValue {
  views: ViewPreferences;
  setView: (screen: ViewScreen, mode: ViewMode) => void;
}

const ViewPreferencesContext = createContext<ViewPreferencesValue | null>(null);

/**
 * Each screen's grid/list choice, from the cookies the workspace layout read. Living in the
 * layout, it outlasts navigations (Back included), so a screen and its loading skeleton always
 * agree on the view.
 */
export function ViewPreferencesProvider({
  initialViews,
  children,
}: {
  initialViews: ViewPreferences;
  children: React.ReactNode;
}) {
  const [views, setViews] = useState(initialViews);

  const setView = useCallback((screen: ViewScreen, mode: ViewMode) => {
    setViews((current) => (current[screen] === mode ? current : { ...current, [screen]: mode }));
    saveViewMode(screen, mode);
  }, []);

  const value = useMemo(() => ({ views, setView }), [views, setView]);
  return <ViewPreferencesContext.Provider value={value}>{children}</ViewPreferencesContext.Provider>;
}

/**
 * A screen's view, and a way to change it that's remembered. Outside the provider (tests,
 * previews) the choice is only kept in local state.
 */
export function useViewMode(screen: ViewScreen, fallback: ViewMode = "grid"): [ViewMode, (mode: ViewMode) => void] {
  const context = useContext(ViewPreferencesContext);
  const [localMode, setLocalMode] = useState<ViewMode>(fallback);
  const mode = context ? (context.views[screen] ?? fallback) : localMode;

  const setMode = useCallback(
    (next: ViewMode) => {
      if (context) context.setView(screen, next);
      else setLocalMode(next);
    },
    [context, screen]
  );

  return [mode, setMode];
}

/**
 * `grid` or `list`, whichever the screen shows. Lets server components, such as a loading
 * skeleton, render both and show the right one.
 */
export function ViewModeSlot({
  screen,
  grid,
  list,
}: {
  screen: ViewScreen;
  grid: React.ReactNode;
  list: React.ReactNode;
}) {
  const [mode] = useViewMode(screen);
  return <>{mode === "list" ? list : grid}</>;
}
