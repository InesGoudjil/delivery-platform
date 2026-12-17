import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "./lib/supabase/middleware";
import { handleWaitlistMiddleware } from "./lib/middleware/waitlist";

export async function proxy(request: NextRequest) {
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();
  request.headers.set("x-request-id", requestId);
  // For the query log (core/observability): server components can't see the path otherwise.
  // Always overwritten, so a path a client sends is never used.
  request.headers.set("x-pathname", request.nextUrl.pathname);

  // 1. Waitlist gatekeeping, preview bypass tokens, and cookies
  const waitlistResponse = await handleWaitlistMiddleware(request, { requestId });
  if (waitlistResponse) {
    return waitlistResponse;
  }

  // Short links (/r/<code>) only redirect to the room, which runs every check itself, so they
  // need no session: no auth call on each click (app/(public)/r/[code]/route.ts).
  if (request.nextUrl.pathname.startsWith("/r/")) {
    const response = NextResponse.next({ request });
    response.headers.set("x-request-id", requestId);
    return response;
  }

  // 2. Auth session refresh, session revocation & route guards
  const response = await updateSession(request);
  response.headers.set("x-request-id", requestId);
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sw.js, manifest.webmanifest, robots.txt, sitemap.xml
     * - images, media, and font assets
     */
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|robots\\.txt|sitemap\\.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|mp4|webm)$).*)",
  ],
};
