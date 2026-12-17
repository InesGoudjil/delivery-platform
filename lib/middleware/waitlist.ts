import { type NextRequest, NextResponse } from "next/server";
import { getWaitlistMode } from "./waitlist-mode";

export const WAITLIST_BYPASS_COOKIE_NAME = "waitlist_bypass";
export const WAITLIST_BYPASS_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

/** What the bypass cookie holds: a hash, so the cookie doesn't give the secret away. */
export async function bypassCookieValue(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`waitlist-bypass:${secret}`));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison: both sides are hashed first, so the lengths match and timing tells nothing. */
export async function secretsMatch(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

export async function isWaitlistBypassed(request: NextRequest): Promise<boolean> {
  const secret = process.env.WAITLIST_BYPASS_SECRET;
  const cookie = request.cookies.get(WAITLIST_BYPASS_COOKIE_NAME)?.value;
  return Boolean(secret && cookie && (await secretsMatch(cookie, await bypassCookieValue(secret))));
}

/**
 * Pages waitlist mode closes: the landing page only. Client rooms, portfolios, sign-in, invites and
 * the admin panel always work. /signup checks for an invite itself (core/security/signup-gate.ts).
 */
export function isClosedByWaitlist(pathname: string): boolean {
  return pathname === "/";
}

/** A signed-in visitor keeps the landing page: /login sends them there, and it isn't secret. */
function looksSignedIn(request: NextRequest): boolean {
  return request.cookies.getAll().some(({ name, value }) => /^sb-.+-auth-token(\.\d+)?$/.test(name) && value !== "");
}

/**
 * Waitlist mode in the middleware: sends visitors of the landing page to /waitlist, and handles the
 * team's preview link (?preview=SECRET, ?preview=clear). Returns null when the request goes on.
 */
export async function handleWaitlistMiddleware(
  request: NextRequest,
  options?: { requestId?: string }
): Promise<NextResponse | null> {
  const { pathname, searchParams } = request.nextUrl;
  const secret = process.env.WAITLIST_BYPASS_SECRET;
  const preview = searchParams.get("preview");

  const redirectTo = (url: URL): NextResponse => {
    const response = NextResponse.redirect(url);
    if (options?.requestId) response.headers.set("x-request-id", options.requestId);
    return response;
  };

  if (preview && (preview === "clear" || (secret && (await secretsMatch(preview, secret))))) {
    const url = request.nextUrl.clone();
    url.searchParams.delete("preview");
    const response = redirectTo(url);
    if (preview === "clear") {
      response.cookies.delete(WAITLIST_BYPASS_COOKIE_NAME);
    } else {
      response.cookies.set(WAITLIST_BYPASS_COOKIE_NAME, await bypassCookieValue(preview), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: WAITLIST_BYPASS_COOKIE_MAX_AGE,
        path: "/",
      });
    }
    return response;
  }

  if (!isClosedByWaitlist(pathname) || looksSignedIn(request)) return null;
  if (!(await getWaitlistMode()).on || (await isWaitlistBypassed(request))) return null;

  // The query stays: ?ref= is a referral.
  const url = request.nextUrl.clone();
  url.pathname = "/waitlist";
  return redirectTo(url);
}
