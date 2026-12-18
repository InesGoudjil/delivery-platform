import type { Workspace } from "@/core/entities/workspace";

/** The workspace this browser opened last. Only a hint: it's used if the person still belongs to it. */
const COOKIE = "cs_last_workspace";
const MAX_AGE = 60 * 60 * 24 * 180;

export function rememberWorkspace(slug: string): void {
  try {
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${COOKIE}=${encodeURIComponent(slug)}; path=/; max-age=${MAX_AGE}; samesite=lax${secure}`;
  } catch {
    // Cookies blocked: the default below applies.
  }
}

/** The remembered slug, from a Cookie header. */
export function lastWorkspaceSlug(cookieHeader: string | null | undefined): string | null {
  const match = (cookieHeader ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

/**
 * The workspace to open after signing in: the last one used in this browser, if they still belong
 * to it. Otherwise their own, unless it's empty and they're in someone else's team: sign-up gives
 * everyone a workspace, and an invited editor's is one they never use.
 */
export function chooseHomeWorkspace<W extends Pick<Workspace, "slug" | "ownerId" | "storageUsedBytes">>(
  workspaces: W[],
  userId: string,
  lastSlug: string | null
): W | null {
  const last = lastSlug ? workspaces.find((w) => w.slug === lastSlug) : undefined;
  if (last) return last;
  const used = workspaces.find((w) => w.ownerId === userId && Number(w.storageUsedBytes) > 0);
  return used ?? workspaces.find((w) => w.ownerId !== userId) ?? workspaces[0] ?? null;
}
