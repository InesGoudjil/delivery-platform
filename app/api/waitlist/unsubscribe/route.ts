import { NextResponse, type NextRequest } from "next/server";
import { getServerServices } from "@/core/server";
import { createScopedLogger } from "@/lib/logger";

const log = createScopedLogger({ route: "api/waitlist/unsubscribe" });

/**
 * One-click unsubscribe (RFC 8058): mail apps POST here themselves. Answers the same for any token.
 * A GET goes to the page with the button, so link scanners never unsubscribe anyone.
 */
export async function POST(request: NextRequest) {
  try {
    const services = await getServerServices();
    await services.waitlist.unsubscribe(request.nextUrl.searchParams.get("t") ?? "");
    return new NextResponse(null, { status: 200 });
  } catch (err) {
    log.error({ err }, "Could not unsubscribe");
    return new NextResponse(null, { status: 503 });
  }
}

export function GET(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.pathname = "/waitlist/unsubscribe";
  return NextResponse.redirect(url);
}
