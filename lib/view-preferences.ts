/**
 * Grid or list: how a screen lays out its items. The choice is kept in a cookie per screen, so
 * the server renders the chosen view (and its loading skeleton) straight away, with no flash of
 * the other one. The workspace layout reads the cookies; see ViewPreferencesProvider.
 */
export type ViewMode = "grid" | "list";

/** The screens with a grid/list switch. */
export type ViewScreen = "deliveries";

const VIEW_SCREENS: ReadonlyArray<ViewScreen> = ["deliveries"];

export type ViewPreferences = Partial<Record<ViewScreen, ViewMode>>;

/** A year. The choice is a preference, not a secret. */
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export function viewCookieName(screen: ViewScreen): string {
  return `cs_view_${screen}`;
}

export function parseViewMode(value: unknown): ViewMode | null {
  return value === "grid" || value === "list" ? value : null;
}

/** The views saved in a request's cookies (`await cookies()` on the server). */
export function readViewPreferences(cookies: {
  get(name: string): { value: string } | undefined;
}): ViewPreferences {
  const views: ViewPreferences = {};
  for (const screen of VIEW_SCREENS) {
    const mode = parseViewMode(cookies.get(viewCookieName(screen))?.value);
    if (mode) views[screen] = mode;
  }
  return views;
}

/** Browser only. */
export function saveViewMode(screen: ViewScreen, mode: ViewMode): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${viewCookieName(screen)}=${mode}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
}
