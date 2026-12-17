import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const unsubscribe = vi.fn();
const refusal = vi.fn();

vi.mock("@/core/server", () => ({ getServerServices: async () => ({ waitlist: { unsubscribe } }) }));
vi.mock("@/lib/auth/form-helpers", () => ({ rateLimitRefusal: (...args: unknown[]) => refusal(...args) }));

import { POST } from "@/app/api/waitlist/unsubscribe/route";

const post = () => new NextRequest("https://app.test/api/waitlist/unsubscribe?t=abc", { method: "POST", headers: { "x-real-ip": "2001:db8:1:2::9" } });

describe("POST /api/waitlist/unsubscribe", () => {
  beforeEach(() => {
    unsubscribe.mockReset().mockResolvedValue(undefined);
    refusal.mockReset().mockResolvedValue(null);
  });

  it("unsubscribes and answers 200", async () => {
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(unsubscribe).toHaveBeenCalledWith("abc");
    expect(refusal.mock.calls[0][1]).toEqual(["unsubscribe-route", "2001:db8:1:2::/64"]);
  });

  it("answers 429 without unsubscribing when the IP is over the limit", async () => {
    refusal.mockResolvedValue("Too many attempts.");
    const res = await POST(post());
    expect(res.status).toBe(429);
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});
