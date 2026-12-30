import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { services } = vi.hoisted(() => ({ services: {} as Record<string, any> }));

vi.mock("@/lib/supabase/server", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/core/container", () => ({ createCoreServices: vi.fn(() => ({ services })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/meta", () => ({ sendServerEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/posthog", () => ({
  capturePurchase: vi.fn(),
  flushServerEvents: vi.fn().mockResolvedValue(undefined),
}));

import { sendServerEvent } from "@/lib/meta";
import { capturePurchase } from "@/lib/posthog";
import { POST } from "@/app/api/webhooks/stripe/route";

const proPlan = { id: "plan_pro", name: "Pro", priceCents: 2900, currency: "USD", billingInterval: "month" };

function webhook(event: Record<string, any>) {
  services.stripe.constructWebhookEvent.mockReturnValue(event);
  return POST(
    new Request("http://localhost:3000/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=test" },
      body: JSON.stringify(event),
    })
  );
}

const completedCheckout = {
  type: "checkout.session.completed",
  data: {
    object: {
      id: "cs_1",
      client_reference_id: "ws_1",
      subscription: "sub_1",
      customer: "cus_1",
      metadata: { workspace_id: "ws_1", plan_id: "plan_pro" },
    },
  },
};

describe("POST /api/webhooks/stripe", () => {
  const savedSecret = process.env.STRIPE_WEBHOOK_SECRET;

  beforeEach(() => {
    vi.mocked(capturePurchase).mockClear();
    vi.mocked(sendServerEvent).mockClear();
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    services.stripe = {
      constructWebhookEvent: vi.fn(),
      retrieveSubscription: vi.fn(),
      applyCompletedCheckout: vi.fn(),
      applySubscriptionUpdate: vi.fn().mockResolvedValue({ applied: true, workspaceId: "ws_1" }),
      applySubscriptionDeleted: vi.fn().mockResolvedValue({ applied: true, workspaceId: "ws_1" }),
    };
    services.subscription = {
      getPlanById: vi.fn().mockResolvedValue(proPlan),
      listAllPlans: vi.fn().mockResolvedValue([proPlan]),
      upgradePlan: vi.fn().mockResolvedValue({}),
      recordInvoice: vi.fn().mockResolvedValue(null),
    };
  });

  afterEach(() => {
    process.env.STRIPE_WEBHOOK_SECRET = savedSecret;
  });

  it("hands a completed checkout to StripeService and reports the purchase", async () => {
    services.stripe.applyCompletedCheckout.mockResolvedValue({ applied: true, workspaceId: "ws_1", plan: proPlan });
    expect((await webhook(completedCheckout)).status).toBe(200);
    expect(services.stripe.applyCompletedCheckout).toHaveBeenCalledWith(completedCheckout.data.object, services.subscription);
    expect(capturePurchase).toHaveBeenCalledTimes(1);
    // The invoice event records the invoice.
    expect(services.subscription.recordInvoice).not.toHaveBeenCalled();
  });

  it("reports the actual charged session.amount_total and session.currency rather than plan list price", async () => {
    services.stripe.applyCompletedCheckout.mockResolvedValue({ applied: true, workspaceId: "ws_1", plan: proPlan });
    const discountedCheckout = {
      type: "checkout.session.completed",
      data: {
        object: {
          ...completedCheckout.data.object,
          amount_total: 1450,
          currency: "eur",
        },
      },
    };
    expect((await webhook(discountedCheckout)).status).toBe(200);
    expect(capturePurchase).toHaveBeenCalledWith(
      expect.objectContaining({ value: 14.5, currency: "EUR", planName: "Pro" })
    );
  });

  it("sends Meta one Purchase for a live paid checkout, and none for a test payment", async () => {
    services.stripe.applyCompletedCheckout.mockResolvedValue({ applied: true, workspaceId: "ws_1", plan: proPlan });
    const paid = (livemode: boolean) => ({
      ...completedCheckout,
      data: { object: { ...completedCheckout.data.object, livemode, payment_status: "paid", amount_total: 2900, currency: "usd" } },
    });
    await webhook(paid(false));
    expect(sendServerEvent).not.toHaveBeenCalled();
    await webhook(paid(true));
    expect(sendServerEvent).toHaveBeenCalledTimes(1);
    expect(sendServerEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: "Purchase",
        eventId: "pur_cs_1",
        customData: expect.objectContaining({ value: 29, currency: "USD", content_name: "Pro" }),
      })
    );
  });

  it("reports nothing for a redelivered or unpaid checkout", async () => {
    services.stripe.applyCompletedCheckout.mockResolvedValue({ applied: false, workspaceId: "ws_1", reason: "duplicate" });
    expect((await webhook(completedCheckout)).status).toBe(200);
    expect(capturePurchase).not.toHaveBeenCalled();
  });

  it("fails so that Stripe retries when the checkout couldn't be saved, without leaking raw error details", async () => {
    services.stripe.applyCompletedCheckout.mockRejectedValue(new Error("internal postgres password xyz"));
    const res = await webhook(completedCheckout);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Server error processing webhook" });
  });

  it("does not leak raw Stripe signature error details", async () => {
    services.stripe.constructWebhookEvent.mockImplementation(() => {
      throw new Error("No signatures found matching the expected signature for payload");
    });
    const res = await POST(
      new Request("http://localhost:3000/api/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "bad" },
        body: "{}",
      })
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Invalid webhook signature" });
  });

  it.each([{ subscription: "sub_1" }, { parent: { subscription_details: { subscription: "sub_1" } } }])(
    "records a paid invoice once via indexed lookup, whichever way it names its subscription (%o)",
    async (shape) => {
      services.subscription.findByProviderSubId = vi.fn().mockResolvedValue({
        workspaceId: "ws_1",
        planId: "plan_pro",
        paymentProviderSubId: "sub_1",
      });
      services.subscription.findByProviderCustId = vi.fn().mockResolvedValue(null);
      const seen = new Set<string>();
      services.stripe.oncePerInvoice = vi.fn(async (id: string, _ws: string, record: () => Promise<void>) => {
        if (seen.has(id)) return false;
        seen.add(id);
        await record();
        return true;
      });
      const event = {
        type: "invoice.payment_succeeded",
        data: { object: { id: "in_1", customer: "cus_1", amount_paid: 2900, currency: "usd", ...shape } },
      };
      await webhook(event);
      await webhook(event);
      expect(services.subscription.findByProviderSubId).toHaveBeenCalledWith("sub_1");
      expect(services.subscription.recordInvoice).toHaveBeenCalledTimes(1);
      expect(services.subscription.recordInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ stripeInvoiceId: "in_1", description: "Pro Plan Payment" })
      );
      expect(capturePurchase).toHaveBeenCalledTimes(1);
      // The checkout already told Meta; a renewal is not a new customer.
      expect(sendServerEvent).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["The Silo", { parent: { subscription_details: { subscription: "sub_x", metadata: { type: "silo_addon" } } } }, null],
    ["The Silo", { subscription: "sub_x" }, { type: "silo_addon" }],
    ["+1 TB Storage", { subscription: "sub_x" }, { type: "storage_addon" }],
    ["subscription", { subscription: "sub_x" }, {}],
  ])("reports an add-on as %s, never as the plan", async (name, shape, metadata) => {
    services.subscription.findByProviderSubId = vi.fn().mockResolvedValue(null);
    services.subscription.findByProviderCustId = vi.fn().mockResolvedValue({
      workspaceId: "ws_1",
      planId: "plan_pro",
      paymentProviderSubId: "sub_1",
      paymentProviderCustId: "cus_1",
    });
    services.stripe.retrieveSubscription.mockResolvedValue({ metadata });
    services.stripe.oncePerInvoice = vi.fn(async (_id: string, _ws: string, record: () => Promise<void>) => (await record(), true));
    await webhook({ type: "invoice.payment_succeeded", data: { object: { id: "in_2", customer: "cus_1", amount_paid: 8900, currency: "usd", ...shape } } });
    expect(capturePurchase).toHaveBeenCalledWith(expect.objectContaining({ planName: name }));
    expect(services.subscription.recordInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ description: name === "subscription" ? "Subscription Payment" : `${name} Payment` })
    );
  });

  it.each(["customer.subscription.created", "customer.subscription.updated"])(
    "hands %s to StripeService, which only follows the current subscription",
    async (type) => {
      const subscription = { id: "sub_old", metadata: { workspace_id: "ws_1" } };
      services.stripe.applySubscriptionUpdate.mockResolvedValue({
        applied: false,
        workspaceId: "ws_1",
        reason: "not_current",
      });

      const res = await webhook({ type, data: { object: subscription } });

      expect(res.status).toBe(200);
      expect(services.stripe.applySubscriptionUpdate).toHaveBeenCalledWith(subscription, services.subscription);
      expect(services.subscription.upgradePlan).not.toHaveBeenCalled();
    }
  );

  it("hands customer.subscription.deleted to StripeService", async () => {
    const subscription = { id: "sub_1", metadata: { workspace_id: "ws_1" } };

    const res = await webhook({ type: "customer.subscription.deleted", data: { object: subscription } });

    expect(res.status).toBe(200);
    expect(services.stripe.applySubscriptionDeleted).toHaveBeenCalledWith(subscription, services.subscription);
  });
});
