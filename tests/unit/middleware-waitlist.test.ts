import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { WAITLIST_BYPASS_COOKIE_NAME, bypassCookieValue, handleWaitlistMiddleware, secretsMatch } from "@/lib/middleware/waitlist";
import { WAITLIST_MODE_CACHE_MS, forgetWaitlistMode, getWaitlistMode } from "@/lib/middleware/waitlist-mode";

const originalEnv = process.env;
const fetchMock = vi.fn();
const saved = (enabled: unknown) => new Response(JSON.stringify([{ value: { enabled } }]));

beforeEach(() => {
  process.env = { ...originalEnv, NEXT_PUBLIC_SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "key" };
  for (const name of ["WAITLIST_ONLY", "NEXT_PUBLIC_WAITLIST_ONLY", "WAITLIST_OVERRIDE", "WAITLIST_BYPASS_SECRET"])
    delete process.env[name];
  forgetWaitlistMode();
  fetchMock.mockReset().mockImplementation(async () => new Response("[]"));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  process.env = originalEnv;
  vi.unstubAllGlobals();
});

describe("getWaitlistMode", () => {
  it("follows the saved switch over WAITLIST_ONLY", async () => {
    process.env.WAITLIST_ONLY = "true";
    fetchMock.mockResolvedValue(saved(false));
    expect(await getWaitlistMode()).toEqual({ on: false, source: "saved" });
  });

  it("follows WAITLIST_ONLY until a switch is saved, so deploying changes nothing", async () => {
    process.env.WAITLIST_ONLY = "true";
    expect(await getWaitlistMode()).toEqual({ on: true, source: "default" });
    forgetWaitlistMode();
    fetchMock.mockResolvedValue(saved("yes"));
    expect(await getWaitlistMode()).toEqual({ on: true, source: "default" });
    forgetWaitlistMode();
    process.env.WAITLIST_ONLY = "false";
    expect((await getWaitlistMode()).on).toBe(false);
  });

  it.each([["on", true], ["OFF", false], ["true", true]])("lets WAITLIST_OVERRIDE=%s win, without asking the database", async (value, on) => {
    process.env.WAITLIST_OVERRIDE = value;
    expect(await getWaitlistMode()).toEqual({ on, source: "override" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks once per 30 seconds, and keeps the last answer while the database is down", async () => {
    fetchMock.mockResolvedValueOnce(saved(true));
    await getWaitlistMode(0);
    await getWaitlistMode(WAITLIST_MODE_CACHE_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRejectedValue(new Error("timeout"));
    expect(await getWaitlistMode(WAITLIST_MODE_CACHE_MS)).toEqual({ on: true, source: "saved" });
    await getWaitlistMode(WAITLIST_MODE_CACHE_MS + 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to WAITLIST_ONLY when the table is missing or the read times out", async () => {
    process.env.WAITLIST_ONLY = "true";
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    expect(await getWaitlistMode()).toEqual({ on: true, source: "default" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://db.test/rest/v1/site_settings?key=eq.waitlist&select=value");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("handleWaitlistMiddleware", () => {
  const go = (path: string, cookie?: string) =>
    handleWaitlistMiddleware(new NextRequest(`https://app.test${path}`, cookie ? { headers: { cookie } } : undefined), {
      requestId: "req-1",
    });

  it("sends the landing page to the waitlist while the mode is on, keeping the referral", async () => {
    process.env.WAITLIST_OVERRIDE = "on";
    const res = await go("/?ref=ABCD1234");
    expect(res?.headers.get("location")).toBe("https://app.test/waitlist?ref=ABCD1234");
    expect(res?.headers.get("x-request-id")).toBe("req-1");
    process.env.WAITLIST_OVERRIDE = "off";
    expect(await go("/")).toBeNull();
  });

  it.each([
    "/waitlist", "/waitlist/unsubscribe", "/demo", "/signup", "/login", "/mfa", "/forgot-password", "/reset-password",
    "/accept-terms", "/welcome/u.secret", "/invite/token", "/deliver/token", "/r/Xk7pQ2mA9d", "/p/studio", "/admin",
    "/studio/deliveries", "/new-workspace", "/contact", "/blog", "/privacy", "/terms", "/api/auth/callback",
  ])("keeps %s open, without asking whether the mode is on", async (path) => {
    process.env.WAITLIST_ONLY = "true";
    expect(await go(path)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the landing page for signed-in visitors: /login sends them there", async () => {
    process.env.WAITLIST_OVERRIDE = "on";
    expect(await go("/", "sb-abc-auth-token.0=x")).toBeNull();
    expect(await go("/", "sb-abc-auth-token=")).not.toBeNull();
    expect(await go("/", "other=x")).not.toBeNull();
  });

  it("unlocks the preview with the secret, and the cookie doesn't hold the secret", async () => {
    process.env.WAITLIST_OVERRIDE = "on";
    process.env.WAITLIST_BYPASS_SECRET = "team_secret";
    const res = await go("/?preview=team_secret&ref=A");
    expect(res?.headers.get("location")).toBe("https://app.test/?ref=A");
    expect(res?.headers.get("set-cookie")).not.toContain("team_secret");
    const value = await bypassCookieValue("team_secret");
    expect(res?.headers.get("set-cookie")).toContain(`${WAITLIST_BYPASS_COOKIE_NAME}=${value}`);
    expect(await go("/", `${WAITLIST_BYPASS_COOKIE_NAME}=${value}`)).toBeNull();
    expect(await go("/", `${WAITLIST_BYPASS_COOKIE_NAME}=team_secret`)).not.toBeNull();
    expect((await go("/?preview=wrong"))?.headers.get("location")).toContain("/waitlist");
  });

  it("clears the preview, and an unset secret unlocks nothing", async () => {
    process.env.WAITLIST_OVERRIDE = "on";
    expect((await go("/waitlist?preview=clear"))?.headers.get("set-cookie")).toContain(`${WAITLIST_BYPASS_COOKIE_NAME}=;`);
    expect((await go("/?preview="))?.headers.get("location")).toContain("/waitlist");
  });

  it("no longer accepts ?bypass=, only ?preview=", async () => {
    process.env.WAITLIST_OVERRIDE = "on";
    process.env.WAITLIST_BYPASS_SECRET = "team_secret";
    const res = await go("/?bypass=team_secret");
    expect(res?.headers.get("location")).toContain("/waitlist");
    expect(res?.headers.get("set-cookie")).toBeNull();
  });
});

describe("secretsMatch", () => {
  it("compares equal secrets, and refuses different ones including different lengths", async () => {
    expect(await secretsMatch("abc", "abc")).toBe(true);
    expect(await secretsMatch("abc", "abd")).toBe(false);
    expect(await secretsMatch("abc", "abcd")).toBe(false);
    expect(await secretsMatch("", "abc")).toBe(false);
  });
});
