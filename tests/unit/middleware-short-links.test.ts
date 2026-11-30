import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

/** The middleware and short links: /r/<code> skips the session work but stays open in waitlist mode. */

const session = vi.hoisted(() => ({ updateSession: vi.fn() }));

vi.mock("@/lib/supabase/middleware", () => ({ updateSession: session.updateSession }));

import { middleware } from "@/middleware";

const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv };
  delete process.env.WAITLIST_ONLY;
  delete process.env.NEXT_PUBLIC_WAITLIST_ONLY;
  session.updateSession.mockReset();
  session.updateSession.mockImplementation(async () => NextResponse.next());
});

afterEach(() => {
  process.env = originalEnv;
});

const request = (path: string) => new NextRequest(`https://cinespace.test${path}`);

describe("middleware and short links", () => {
  it("lets /r/<code> through without the session work, with a request id", async () => {
    const res = await middleware(request("/r/Xk7pQ2mA9d"));
    expect(session.updateSession).not.toHaveBeenCalled();
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("still does the session work everywhere else, /r on its own included", async () => {
    for (const path of ["/deliver/abc123token", "/r", "/rabbit/deliveries", "/studio/deliveries"]) {
      session.updateSession.mockClear();
      await middleware(request(path));
      expect(session.updateSession, path).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps client links open in waitlist mode", async () => {
    process.env.WAITLIST_ONLY = "true";
    for (const path of ["/r/Xk7pQ2mA9d", "/deliver/abc123token"]) {
      const res = await middleware(request(path));
      expect(res.headers.get("location"), path).toBeNull();
    }
  });
});
