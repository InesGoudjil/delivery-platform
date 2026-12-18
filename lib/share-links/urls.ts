/**
 * Client-room URLs, for the server and the browser alike.
 *
 * - The room's own URL is /deliver/<token>. The studio's "Open" buttons use it, and so does any
 *   link that has no short code yet.
 * - What a client is sent is the short URL, /r/<code>, once short links are switched on
 *   (NEXT_PUBLIC_SHORT_LINKS) and the link has a code. Codes come from the database
 *   (20261128120000_share_link_short_codes.sql), so before that migration every link stays long.
 *
 * Plan: plans/short-links-implementation-plan-2026-11-22.md.
 */

/** A link as far as its URL goes: the room's token, and the short code when it has one. */
export interface LinkKey {
  token: string;
  shortCode?: string | null;
}

/**
 * Short links are switched on: NEXT_PUBLIC_SHORT_LINKS is "on", "true" or "1". Read as a literal
 * so Next.js builds it into the browser code too; changing it takes a new deployment.
 */
export function shortLinksEnabled(): boolean {
  const value = process.env.NEXT_PUBLIC_SHORT_LINKS?.trim().toLowerCase();
  return value === "on" || value === "true" || value === "1";
}

/** The room's own URL. `origin` without a trailing slash; "" gives a path. */
export function roomUrl(token: string, origin = ""): string {
  return `${origin}/deliver/${encodeURIComponent(token)}`;
}

/** What a client is sent: the short URL when short links are on and the link has a code, else the room's URL. */
export function clientLinkUrl(link: LinkKey, origin = ""): string {
  if (shortLinksEnabled() && link.shortCode) return `${origin}/r/${encodeURIComponent(link.shortCode)}`;
  return roomUrl(link.token, origin);
}
