import type { NextRequest } from "next/server";
import { getServerAdminServices } from "@/core/server";
import { isWellFormedShortCode } from "@/core/entities/share-link";
import { findOpenRoomToken } from "@/core/security/client-room";
import { isPreviewBot } from "@/lib/share-links/preview-bots";
import {
  admitShortLinkVisitor,
  recordShortLinkMiss,
  reportShortLinkLookupFailure,
  shortLinkVisitorKey,
} from "@/lib/share-links/short-link-limits";
import {
  deadLinkResponse,
  previewCardResponse,
  redirectToRoomResponse,
  tryAgainResponse,
} from "@/lib/share-links/short-link-pages";

/**
 * GET /r/<code>: a share link's short URL (plans/short-links-implementation-plan-2026-11-22.md).
 *
 * The code is only an alias for the link's token: this route redirects to /deliver/<token>,
 * where the room gate (core/security/client-room.ts) runs every check as usual. In order:
 *
 * 1. A code of the wrong shape gets the dead-link page, without touching anything else.
 * 2. Link-preview bots get a generic card: no lookup, no token (lib/share-links/preview-bots.ts).
 * 3. Rate limits per visitor (lib/share-links/short-link-limits.ts).
 * 4. The lookup. An open or passcode-protected room gets a 307. Every other code (unknown,
 *    replaced, deleted, turned off, expired, archived, suspended) gets the same 404 page and
 *    counts as a miss. A failed lookup gets 503, never "dead link".
 *
 * Nothing is recorded on the link here: the room counts the visit itself. No session is needed,
 * so the middleware skips its session work for /r/.
 */

export const dynamic = "force-dynamic";

/** How long to tell a visitor to wait when a lookup failed. */
const LOOKUP_RETRY_SECONDS = 30;

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!isWellFormedShortCode(code)) return deadLinkResponse();
  if (isPreviewBot(request.headers.get("user-agent"))) return previewCardResponse();

  const visitor = shortLinkVisitorKey(request.headers);
  const admission = await admitShortLinkVisitor(visitor);
  if (!admission.allowed) return tryAgainResponse(429, admission.retryAfterSeconds);

  let token: string | null;
  try {
    // Logged with the request; the log shows /r/[secret], never the code.
    const services = await getServerAdminServices({ request: true });
    token = await findOpenRoomToken(services, code);
  } catch (err) {
    reportShortLinkLookupFailure(err);
    return tryAgainResponse(503, LOOKUP_RETRY_SECONDS);
  }

  if (!token) {
    await recordShortLinkMiss(visitor);
    return deadLinkResponse();
  }
  return redirectToRoomResponse(token);
}
