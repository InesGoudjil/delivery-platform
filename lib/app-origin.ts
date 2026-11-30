import { env } from "@/lib/env";

/**
 * The app's public origin from NEXT_PUBLIC_APP_URL, for links in emails and WhatsApp
 * messages. Null when it isn't set to a usable URL, or still points at localhost in
 * production (a link nobody could open).
 */
export function configuredAppOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL || env.NEXT_PUBLIC_APP_URL;
  if (!configured) return null;
  try {
    const origin = new URL(configured).origin;
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    return isLocal && process.env.NODE_ENV === "production" ? null : origin;
  } catch {
    return null;
  }
}

/** Why a message with a link wasn't sent. */
export const APP_ORIGIN_MISSING =
  "Links can't be made because NEXT_PUBLIC_APP_URL isn't set to the app's public URL.";

/**
 * The origin for a link in an email or WhatsApp message: the one the caller resolved, else the
 * configured NEXT_PUBLIC_APP_URL. Throws when there's neither, so no message ever carries a link
 * on an address we don't control (a client-room link is the room's key). Messages go out after
 * the work they report on, so only the message fails.
 */
export function linkOrigin(origin?: string | null): string {
  const value = origin?.trim() || configuredAppOrigin();
  if (!value) throw new Error(APP_ORIGIN_MISSING);
  return value.replace(/\/+$/, "");
}
