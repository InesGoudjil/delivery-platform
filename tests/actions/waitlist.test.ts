import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  sendServerEvent: vi.fn(),
  capture: vi.fn(),
  flush: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: mocks.after }));
vi.mock("@/lib/meta", () => ({ sendServerEvent: mocks.sendServerEvent }));
vi.mock("@/lib/posthog", () => ({ captureWaitlistLead: mocks.capture, flushServerEvents: mocks.flush }));

import * as serverModule from "@/core/server";
import { WaitlistInputError } from "@/core/services/waitlist.service";
import { checkWaitlistStatusAction, joinWaitlistAction, unsubscribeWaitlistAction } from "@/app/actions/waitlist";
import { POST, GET } from "@/app/api/waitlist/unsubscribe/route";
import * as turnstile from "@/lib/security/turnstile";
import { defaultSiteSetting } from "@/lib/site-settings";
import * as upstash from "@/lib/upstash";
import { NextRequest } from "next/server";

vi.mock("@/lib/upstash", async (original) => ({ ...(await original<object>()), checkRateLimit: vi.fn() }));

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe("public waitlist actions", () => {
  let services: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    for (const mock of Object.values(mocks)) mock.mockReset();
    vi.mocked(upstash.checkRateLimit).mockResolvedValue({ success: true } as never);
    services = {
      waitlist: {
        join: vi.fn().mockResolvedValue({ created: true, emailQueued: true }),
        queueStatusEmail: vi.fn().mockResolvedValue(true),
        unsubscribe: vi.fn().mockResolvedValue(true),
      },
      waitlistEmail: { flush: vi.fn() },
      siteSettings: { get: vi.fn().mockResolvedValue(defaultSiteSetting("waitlist")) },
    };
    vi.spyOn(serverModule, "getServerServices").mockResolvedValue(services);
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(services);
    vi.spyOn(turnstile, "verifyTurnstileToken").mockResolvedValue(true);
  });

  const runAfter = async () => {
    for (const [task] of mocks.after.mock.calls) await task();
  };
  const valid = { email: "Ann@test.com", name: "Ann", role: "Studio", referralCode: "ABCD1234" };

  it("answers new and known addresses identically, and counts the lead only for a new one", async () => {
    const fresh = await joinWaitlistAction(form(valid));
    await runAfter();
    expect(mocks.sendServerEvent).toHaveBeenCalledTimes(1);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(services.waitlistEmail.flush).toHaveBeenCalledWith("http://localhost:3000", 5);

    mocks.after.mockReset();
    services.waitlist.join.mockResolvedValue({ created: false, emailQueued: false });
    const repeat = await joinWaitlistAction(form({ ...valid, email: "ann@TEST.com" }));
    await runAfter();
    expect(repeat).toEqual(fresh);
    expect(mocks.sendServerEvent).toHaveBeenCalledTimes(1);
    expect(Object.keys(fresh).sort()).toEqual(["eventId", "success"]);
  });

  it("gives a bot that fills the honeypot the same answer, and does nothing", async () => {
    const human = await joinWaitlistAction(form(valid));
    services.waitlist.join.mockClear();
    expect(await joinWaitlistAction(form({ ...valid, hp_field: "x" }))).toEqual(human);
    expect(services.waitlist.join).not.toHaveBeenCalled();
  });

  it("refuses bad input, unknown roles, failed bot checks and too many tries", async () => {
    expect((await joinWaitlistAction(form({ email: "nope" }))).success).toBe(false);
    expect((await joinWaitlistAction(form({ ...valid, role: "Hacker" }))).success).toBe(false);
    vi.mocked(turnstile.verifyTurnstileToken).mockResolvedValue(false);
    expect((await joinWaitlistAction(form(valid))).error).toBe(turnstile.CAPTCHA_FAILED_MESSAGE);
    vi.mocked(upstash.checkRateLimit).mockResolvedValue({ success: false, error: "Slow down" } as never);
    expect((await joinWaitlistAction(form(valid))).error).toBe("Slow down");
    expect(services.waitlist.join).not.toHaveBeenCalled();
  });

  it("respects the closed list and the referral switch, and works when settings can't be read", async () => {
    services.siteSettings.get.mockResolvedValue({ ...defaultSiteSetting("waitlist"), joinsOpen: false });
    expect((await joinWaitlistAction(form(valid))).error).toMatch(/closed/);
    services.siteSettings.get.mockResolvedValue({ ...defaultSiteSetting("waitlist"), referralsEnabled: false });
    await joinWaitlistAction(form(valid));
    expect(services.waitlist.join).toHaveBeenCalledWith(expect.objectContaining({ referralPoints: 0 }));
    services.siteSettings.get.mockRejectedValue(new Error("no table"));
    expect((await joinWaitlistAction(form(valid))).success).toBe(true);
  });

  it("never shows a database error, but shows why an address was refused", async () => {
    services.waitlist.join.mockRejectedValue(new Error('duplicate key value violates "secret_constraint"'));
    expect((await joinWaitlistAction(form(valid))).error).not.toMatch(/secret/);
    services.waitlist.join.mockRejectedValue(new WaitlistInputError("Not permitted."));
    expect((await joinWaitlistAction(form(valid))).error).toBe("Not permitted.");
  });

  it("answers a status check the same for every address, with a rate limit and bot check", async () => {
    const known = await checkWaitlistStatusAction(form({ email: "ann@test.com" }));
    services.waitlist.queueStatusEmail.mockResolvedValue(false);
    expect(await checkWaitlistStatusAction(form({ email: "nobody@test.com" }))).toEqual(known);
    expect(known).toEqual({ success: true });
    vi.mocked(turnstile.verifyTurnstileToken).mockResolvedValue(false);
    expect((await checkWaitlistStatusAction(form({ email: "ann@test.com" }))).success).toBe(false);
    vi.mocked(upstash.checkRateLimit).mockResolvedValue({ success: false, error: "Slow down" } as never);
    expect((await checkWaitlistStatusAction(form({ email: "ann@test.com" }))).error).toBe("Slow down");
  });

  it("unsubscribes by button or one click, never by opening a link", async () => {
    expect(await unsubscribeWaitlistAction("t")).toEqual({ success: true });
    services.waitlist.unsubscribe.mockClear();
    const url = "https://app.test/api/waitlist/unsubscribe?t=abc";
    expect(GET(new NextRequest(url)).headers.get("location")).toBe("https://app.test/waitlist/unsubscribe?t=abc");
    expect(services.waitlist.unsubscribe).not.toHaveBeenCalled();
    expect((await POST(new NextRequest(url, { method: "POST" }))).status).toBe(200);
    expect(services.waitlist.unsubscribe).toHaveBeenCalledWith("abc");
    services.waitlist.unsubscribe.mockResolvedValue(false);
    expect((await POST(new NextRequest(url, { method: "POST" }))).status).toBe(200);
  });

  it("ignores malformed or oversized referral codes instead of blocking join", async () => {
    const longRef = "A".repeat(80);
    const res = await joinWaitlistAction(form({ ...valid, referralCode: longRef }));
    expect(res.success).toBe(true);
    expect(services.waitlist.join).toHaveBeenCalledWith(expect.objectContaining({ referralCode: undefined }));

    services.waitlist.join.mockClear();
    const dirtyRef = await joinWaitlistAction(form({ ...valid, referralCode: "bad code!!" }));
    expect(dirtyRef.success).toBe(true);
    expect(services.waitlist.join).toHaveBeenCalledWith(expect.objectContaining({ referralCode: undefined }));
  });

  it("fails open when the rate limiter throws so Redis outages do not break signups", async () => {
    vi.mocked(upstash.checkRateLimit).mockRejectedValue(new Error("Upstash unreachable"));
    expect((await joinWaitlistAction(form(valid))).success).toBe(true);
    expect((await checkWaitlistStatusAction(form({ email: "ann@test.com" }))).success).toBe(true);
    expect((await unsubscribeWaitlistAction("t")).success).toBe(true);
  });
});
