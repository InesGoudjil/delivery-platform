import { beforeEach, describe, expect, it, vi } from "vitest";
import { BillingError } from "@/core/errors/billing-error";

const { services, checkRateLimitMock } = vi.hoisted(() => ({
  services: {} as Record<string, any>,
  checkRateLimitMock: vi.fn(),
}));

vi.mock("@/core/server", () => ({
  getServerServices: vi.fn(async () => services),
}));
vi.mock("@/lib/app-origin", () => ({
  configuredAppOrigin: vi.fn(() => "https://cinespace.pro"),
}));
vi.mock("@/lib/upstash/assert-rate-limit", () => ({
  checkRateLimit: checkRateLimitMock,
}));

import { POST as checkoutPOST } from "@/app/api/stripe/checkout/route";
import { POST as portalPOST } from "@/app/api/stripe/portal/route";

const validWorkspaceId = "11111111-1111-4111-8111-111111111111";
const validPlanId = "22222222-2222-4222-8222-222222222222";

describe("Stripe checkout & portal routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkRateLimitMock.mockResolvedValue({ success: true, remaining: 9, reset: Date.now() + 60_000 });
    services.auth = {
      getCurrentUser: vi.fn().mockResolvedValue({ id: "user_1", email: "owner@studio.test" }),
    };
    services.stripe = {
      changePlan: vi.fn(),
      createBillingPortalSession: vi.fn(),
    };
    services.subscription = {
      getPlanById: vi.fn(),
    };
    services.billing = {
      planChanged: vi.fn().mockResolvedValue(undefined),
    };
  });

  it("maps BillingError(403) on checkout to HTTP 403 without returning 500", async () => {
    services.stripe.changePlan.mockRejectedValue(
      new BillingError("Permission denied for this workspace. Only the owner can change subscriptions.", 403, "forbidden")
    );

    const res = await checkoutPOST(
      new Request("https://cinespace.pro/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: validWorkspaceId, planId: validPlanId }),
      })
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      error: "Permission denied for this workspace. Only the owner can change subscriptions.",
    });
  });

  it("sanitizes unexpected errors on checkout into a generic 500", async () => {
    services.stripe.changePlan.mockRejectedValue(new Error("raw stripe secret detail"));

    const res = await checkoutPOST(
      new Request("https://cinespace.pro/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: validWorkspaceId, planId: validPlanId }),
      })
    );

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: "Something went wrong processing your billing request.",
    });
  });

  it("rate-limits checkout with HTTP 429 and Retry-After", async () => {
    checkRateLimitMock.mockResolvedValue({
      success: false,
      error: "Too many billing requests.",
      remaining: 0,
      reset: Date.now() + 30_000,
    });

    const res = await checkoutPOST(
      new Request("https://cinespace.pro/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: validWorkspaceId, planId: validPlanId }),
      })
    );

    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(services.stripe.changePlan).not.toHaveBeenCalled();
  });

  it("maps BillingError(400) on portal to HTTP 400", async () => {
    services.stripe.createBillingPortalSession.mockRejectedValue(
      new BillingError("No active Stripe billing history found for this workspace.", 400, "no_billing_history")
    );

    const res = await portalPOST(
      new Request("https://cinespace.pro/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: validWorkspaceId }),
      })
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "No active Stripe billing history found for this workspace.",
    });
  });

  it("rate-limits portal with HTTP 429", async () => {
    checkRateLimitMock.mockResolvedValue({
      success: false,
      error: "Too many billing portal requests.",
      remaining: 0,
      reset: Date.now() + 45_000,
    });

    const res = await portalPOST(
      new Request("https://cinespace.pro/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: validWorkspaceId }),
      })
    );

    expect(res.status).toBe(429);
    expect(services.stripe.createBillingPortalSession).not.toHaveBeenCalled();
  });
});
