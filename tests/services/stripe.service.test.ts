import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/stripe/client", () => ({
  getStripeClient: vi.fn(),
  createStripeProductAndPrice: vi.fn(),
  archiveStripeProductAndPrice: vi.fn(),
}));

import { getStripeClient } from "@/lib/stripe/client";
import { StripeService } from "@/core/services/stripe.service";

describe("StripeService", () => {
  let stripe: any;
  let subscriptionRepo: any;
  let planRepo: any;
  let memberRepo: any;
  let workspaceRepo: any;
  let billingEventRepo: any;
  let addonRepo: any;
  let claimed: Set<string>;
  let subscriptionService: any;
  let service: StripeService;

  const addonSession = (overrides: Record<string, any> = {}) => ({
    id: "cs_addon_1",
    status: "complete",
    payment_status: "paid",
    client_reference_id: "ws_1",
    customer: "cus_1",
    invoice: "in_1",
    subscription: { id: "sub_addon", status: "active" },
    metadata: { type: "storage_addon", storage_gb_delta: "1024", workspace_id: "ws_1" },
    line_items: { data: [] },
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();

    stripe = {
      billingPortal: { sessions: { create: vi.fn().mockResolvedValue({ url: "https://billing.test/portal" }) } },
      customers: { retrieve: vi.fn().mockResolvedValue({ id: "cus_1", deleted: false }) },
      checkout: { sessions: { retrieve: vi.fn() } },
      subscriptions: { retrieve: vi.fn(), list: vi.fn().mockResolvedValue({ data: [] }) },
    };
    vi.mocked(getStripeClient).mockReturnValue(stripe);

    subscriptionRepo = {
      findByWorkspaceId: vi.fn().mockResolvedValue({ paymentProviderCustId: "cus_1" }),
    };
    planRepo = {
      findById: vi.fn().mockResolvedValue({
        id: "plan_pro",
        name: "Pro",
        priceCents: 2900,
        currency: "USD",
        billingInterval: "month",
      }),
      listAllPlans: vi.fn().mockResolvedValue([]),
    };
    memberRepo = { findByWorkspaceAndUserId: vi.fn().mockResolvedValue(null) };
    workspaceRepo = { findById: vi.fn().mockResolvedValue({ id: "ws_1", slug: "ws-1", ownerId: "owner_1" }) };

    claimed = new Set<string>();
    billingEventRepo = {
      claim: vi.fn(async (id: string) => {
        if (claimed.has(id)) return false;
        claimed.add(id);
        return true;
      }),
      release: vi.fn(async (id: string) => {
        claimed.delete(id);
      }),
    };

    subscriptionService = {
      getFeatures: vi.fn().mockResolvedValue({ storage_gb: 50, team_seats: 3, silo_archive: true }),
      getFeatureOverrides: vi.fn().mockResolvedValue({}),
      updateWorkspaceFeatures: vi.fn().mockResolvedValue({}),
      recordInvoice: vi.fn().mockResolvedValue(null),
      upgradePlan: vi.fn().mockResolvedValue({}),
    };

    addonRepo = { storageGb: vi.fn(), save: vi.fn().mockResolvedValue(true) };
    service = new StripeService(subscriptionRepo, planRepo, memberRepo, workspaceRepo, billingEventRepo, addonRepo);
  });

  describe("createBillingPortalSession", () => {
    const input = { workspaceId: "ws_1", userId: "intruder", origin: "https://app.test" };

    it("refuses users who are not owners of the workspace", async () => {
      await expect(service.createBillingPortalSession(input)).rejects.toThrow(/Permission denied/);
      expect(subscriptionRepo.findByWorkspaceId).not.toHaveBeenCalled();
      expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    });

    it("refuses viewers, editors and admins", async () => {
      for (const role of ["viewer", "editor", "admin"]) {
        memberRepo.findByWorkspaceAndUserId.mockResolvedValue({ role });
        await expect(service.createBillingPortalSession(input)).rejects.toThrow(/Permission denied/);
      }
      expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    });

    it("opens the portal for a co-owner", async () => {
      memberRepo.findByWorkspaceAndUserId.mockResolvedValue({ role: "owner" });
      const result = await service.createBillingPortalSession(input);
      expect(result.url).toBe("https://billing.test/portal");
      expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({ customer: "cus_1" })
      );
    });

    it("opens the portal for the workspace owner", async () => {
      const result = await service.createBillingPortalSession({ ...input, userId: "owner_1" });
      expect(result.url).toBe("https://billing.test/portal");
    });
  });

  describe("the Silo add-on", () => {
    const siloSub = (extra: Record<string, any> = {}) => ({
      id: "sub_silo", status: "active", customer: "cus_1", cancel_at_period_end: false,
      metadata: { type: "silo_addon", workspace_id: "ws_1" },
      items: { data: [{ id: "si_1", quantity: 2, current_period_end: 1900000000 }] },
      ...extra,
    });
    const buy = (extra: Record<string, any> = {}) =>
      service.setSiloStorage({ workspaceId: "ws_1", userId: "owner_1", origin: "https://app.test", tb: 3, minimumTb: 0, ...extra });

    beforeEach(() => {
      stripe.checkout.sessions.list = vi.fn().mockResolvedValue({ data: [{ id: "cs_old", metadata: { type: "silo_addon" } }, { id: "cs_plan", metadata: {} }] });
      stripe.checkout.sessions.expire = vi.fn();
      stripe.checkout.sessions.create = vi.fn().mockResolvedValue({ url: "https://stripe.test/pay" });
      stripe.subscriptions.update = vi.fn();
      stripe.subscriptions.retrieve.mockResolvedValue(siloSub());
    });

    it("is for the owner only", async () => {
      await expect(buy({ userId: "someone" })).rejects.toThrow(/Only the owner/);
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it.each([0, 51, 1.5])("refuses %s TB", async (tb) => {
      await expect(buy({ tb })).rejects.toThrow(/between 1 and 50/);
    });

    it("is bought per TB, yearly, at $89, with one checkout open at a time", async () => {
      expect(await buy()).toEqual({ action: "checkout", url: "https://stripe.test/pay" });
      expect(stripe.checkout.sessions.expire.mock.calls).toEqual([["cs_old"]]);
      const [session] = stripe.checkout.sessions.create.mock.calls[0];
      expect(session.line_items[0]).toMatchObject({ quantity: 3, price_data: { unit_amount: 8900, currency: "usd", recurring: { interval: "year" } } });
      expect(session.subscription_data.metadata).toMatchObject({ type: "silo_addon", workspace_id: "ws_1" });
      expect(session).not.toHaveProperty("discounts");
      expect(session).not.toHaveProperty("allow_promotion_codes");
    });

    it("changes the subscription it has, once confirmed, and never opens a second one", async () => {
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub()] });
      expect(await buy()).toMatchObject({ action: "confirm" });
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(await buy({ confirmed: true })).toMatchObject({ action: "updated" });
      expect(stripe.subscriptions.update).toHaveBeenCalledWith("sub_silo", expect.objectContaining({
        items: [{ id: "si_1", quantity: 3 }], payment_behavior: "error_if_incomplete", proration_behavior: "always_invoice",
      }));
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("gives no more storage when the card is declined", async () => {
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub()] });
      stripe.subscriptions.update.mockRejectedValue(new Error("declined"));
      await expect(buy({ confirmed: true })).rejects.toThrow("declined");
      expect(addonRepo.save).not.toHaveBeenCalled();
    });

    it("can't be lowered below what's archived", async () => {
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub()] });
      await expect(buy({ tb: 1, minimumTb: 2, confirmed: true })).rejects.toThrow(/Restore or delete/);
    });

    it.each(["past_due", "unpaid"])("isn't changed or bought twice while it's %s", async (status) => {
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub({ status })] });
      await expect(buy({ confirmed: true })).rejects.toThrow(/payment issue/);
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("can't be handed back after its restores were used, though it can stay or grow", async () => {
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub({ items: { data: [{ id: "si_1", quantity: 4 }] } })] });
      await expect(buy({ tb: 1, restoredTb: 3, confirmed: true })).rejects.toThrow(/below 3 TB/);
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(await buy({ tb: 3, restoredTb: 3, confirmed: true })).toMatchObject({ action: "updated" });
      // More restored than bought (storage we gave once): growing stays possible.
      expect(await buy({ tb: 5, restoredTb: 9, confirmed: true })).toMatchObject({ action: "updated" });
    });

    it("can be lowered where nothing more is sold", async () => {
      const refuseMore = "Not on your plan.";
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(null);
      await expect(buy({ tb: 1, refuseMore })).rejects.toThrow(refuseMore);
      subscriptionRepo.findByWorkspaceId.mockResolvedValue({ paymentProviderCustId: "cus_1" });
      await expect(buy({ tb: 1, refuseMore })).rejects.toThrow(refuseMore);
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub()] });
      await expect(buy({ tb: 3, refuseMore, confirmed: true })).rejects.toThrow(refuseMore);
      expect(await buy({ tb: 1, refuseMore, confirmed: true })).toMatchObject({ action: "updated" });
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it.each([
      [3, { cancel_at_period_end: true }, { cancel_at_period_end: false }],
      [3, { cancel_at: 1900000000 }, { cancel_at: "" }],
      [2, { cancel_at_period_end: true }, { cancel_at_period_end: false }],
      [1, { cancel_at_period_end: true }, {}],
    ])("going to %s TB with %o scheduled sends %o", async (tb, scheduled, expected) => {
      stripe.subscriptions.list.mockResolvedValue({ data: [siloSub(scheduled)] });
      await buy({ tb, confirmed: true });
      const [, params] = stripe.subscriptions.update.mock.calls[0];
      const { cancel_at, cancel_at_period_end } = params;
      expect(JSON.parse(JSON.stringify({ cancel_at, cancel_at_period_end }))).toEqual(expected);
    });

    describe("cancelling", () => {
      const change = (cancel: boolean, extra: Record<string, any> = {}) =>
        service.setSiloCancellation({ workspaceId: "ws_1", userId: "owner_1", subscriptionId: "sub_silo", cancel, ...extra });
      beforeEach(() => {
        stripe.subscriptions.cancel = vi.fn();
      });

      it("is for the owner, and for this workspace's own Silo subscription", async () => {
        await expect(change(true, { userId: "someone" })).rejects.toThrow(/Only the owner/);
        for (const metadata of [{ type: "silo_addon", workspace_id: "ws_2" }, { workspace_id: "ws_1" }, { type: "storage_addon", workspace_id: "ws_1" }]) {
          stripe.subscriptions.retrieve.mockResolvedValue(siloSub({ metadata }));
          await expect(change(true)).rejects.toThrow(/couldn't find/);
        }
        expect(stripe.subscriptions.update).not.toHaveBeenCalled();
        expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
      });

      it("ends with the paid year, and is saved", async () => {
        stripe.subscriptions.update.mockImplementation(async () => {
          stripe.subscriptions.retrieve.mockResolvedValue(siloSub({ cancel_at_period_end: true }));
        });
        const end = new Date(1900000000 * 1000).toISOString();
        expect(await change(true)).toEqual({ endsAt: end });
        expect(stripe.subscriptions.update).toHaveBeenCalledWith("sub_silo", { cancel_at_period_end: true });
        expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
        expect(addonRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ cancelAt: end }));
      });

      it("can be taken back, and asking twice changes nothing", async () => {
        await change(false);
        expect(stripe.subscriptions.update).not.toHaveBeenCalled();
        stripe.subscriptions.retrieve.mockResolvedValue(siloSub({ cancel_at_period_end: true }));
        await change(true);
        expect(stripe.subscriptions.update).not.toHaveBeenCalled();
        await change(false);
        expect(stripe.subscriptions.update).toHaveBeenCalledWith("sub_silo", { cancel_at_period_end: false });
      });

      it.each(["past_due", "unpaid"])("ends at once while %s: that year isn't paid", async (status) => {
        stripe.subscriptions.retrieve.mockResolvedValue(siloSub({ status }));
        await change(true);
        expect(stripe.subscriptions.cancel).toHaveBeenCalledWith("sub_silo");
        await expect(change(false)).rejects.toThrow(/payment issue/);
      });

      it("corrects our record when it has ended already", async () => {
        stripe.subscriptions.retrieve.mockResolvedValue(siloSub({ status: "canceled" }));
        await expect(change(true)).rejects.toThrow(/already ended/);
        expect(addonRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: "canceled" }));
      });
    });

    it.each(["active", "past_due", "unpaid", "canceled"])("follows Stripe's status %s and never touches the plan", async (status) => {
      stripe.subscriptions.retrieve.mockResolvedValue(siloSub({ status }));
      const event = siloSub() as any;
      await service.applySubscriptionUpdate(event, subscriptionService);
      await service.applySubscriptionDeleted(event, subscriptionService);
      await service.applyCompletedCheckout({ id: "cs", client_reference_id: "ws_1", subscription: "sub_silo", metadata: { type: "silo_addon" } } as any, subscriptionService);
      expect(addonRepo.save).toHaveBeenCalledTimes(3);
      for (const [saved] of addonRepo.save.mock.calls) expect(saved).toMatchObject({ kind: "silo", siloTb: 2, storageGb: 0, status });
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
      expect(subscriptionService.cancelSubscription ?? vi.fn()).not.toHaveBeenCalled();
    });
  });

  describe("syncCheckoutSession", () => {
    const addonSub = (status = "active", extra: Record<string, any> = {}) => ({
      id: "sub_addon", status, customer: "cus_1",
      metadata: { type: "storage_addon", storage_gb_delta: "1024", workspace_id: "ws_1" },
      items: { data: [{ quantity: 1, price: { id: "price_addon" }, current_period_end: 1900000000 }] },
      ...extra,
    });

    it("records a storage add-on from its subscription, whatever happens to the success URL", async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue(addonSession());
      stripe.subscriptions.retrieve.mockResolvedValue(addonSub());
      for (let i = 0; i < 3; i++) {
        expect((await service.syncCheckoutSession("cs_addon_1", subscriptionService)).success).toBe(true);
      }
      expect(addonRepo.save).toHaveBeenCalledWith({
        stripeSubscriptionId: "sub_addon", workspaceId: "ws_1", kind: "storage", siloTb: 0, storageGb: 1024, status: "active",
        cancelAt: null, currentPeriodEnd: new Date(1900000000 * 1000).toISOString(),
      });
      // No permanent total, and Stripe's own invoice is the only one.
      expect(subscriptionService.updateWorkspaceFeatures).not.toHaveBeenCalled();
      expect(subscriptionService.recordInvoice).not.toHaveBeenCalled();
    });

    it("grants nothing when the subscription is no longer active", async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue(
        addonSession({ subscription: { id: "sub_addon", status: "canceled" } })
      );
      expect((await service.syncCheckoutSession("cs_addon_1", subscriptionService)).success).toBe(false);
      expect(addonRepo.save).not.toHaveBeenCalled();
    });

    it.each(["active", "past_due", "unpaid", "canceled"])("records Stripe's status %s from every event", async (status) => {
      stripe.subscriptions.retrieve.mockResolvedValue(addonSub(status, { items: { data: [{ quantity: 2 }] } }));
      const event = { id: "sub_addon", metadata: { type: "storage_addon", workspace_id: "ws_FORGED" } } as any;
      await service.applySubscriptionUpdate(event, subscriptionService);
      await service.applySubscriptionDeleted(event, subscriptionService);
      await service.applyCompletedCheckout(
        { id: "cs", client_reference_id: "ws_1", subscription: "sub_addon", metadata: { type: "storage_addon" } } as any,
        subscriptionService
      );
      expect(addonRepo.save).toHaveBeenCalledTimes(3);
      for (const [saved] of addonRepo.save.mock.calls) {
        expect(saved).toMatchObject({ workspaceId: "ws_1", status, storageGb: 2048 });
      }
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it("does not re-activate a plan when an old success URL is replayed", async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue(
        addonSession({
          id: "cs_plan_1",
          metadata: { plan_id: "plan_pro", workspace_id: "ws_1" },
          subscription: { id: "sub_plan", status: "active" },
        })
      );

      stripe.subscriptions.retrieve.mockResolvedValue({
        id: "sub_plan", status: "active", customer: "cus_1", metadata: {}, items: { data: [{ price: { id: "price_x" } }] },
      });

      const first = await service.syncCheckoutSession("cs_plan_1", subscriptionService);
      const replay = await service.syncCheckoutSession("cs_plan_1", subscriptionService);

      expect(first).toMatchObject({ success: true, planName: "Pro" });
      expect(replay).toMatchObject({ success: true, planName: "Pro" });
      expect(subscriptionService.upgradePlan).toHaveBeenCalledTimes(1);
    });

    it("refuses to apply anything without the billing ledger", async () => {
      const withoutLedger = new StripeService(subscriptionRepo, planRepo, memberRepo, workspaceRepo);
      stripe.checkout.sessions.retrieve.mockResolvedValue(addonSession());

      const result = await withoutLedger.syncCheckoutSession("cs_addon_1", subscriptionService);

      expect(result.success).toBe(false);
      expect(subscriptionService.updateWorkspaceFeatures).not.toHaveBeenCalled();
    });
  });

  // Plans as the `plans` table has them: monthly tiers plus a yearly twin of Pro.
  const plans: Record<string, any> = {
    plan_basic: { id: "plan_basic", isActive: true, name: "Basic", slug: "basic", priceCents: 1200, currency: "USD", billingInterval: "month", stripePriceId: "price_basic_month" },
    plan_pro: { id: "plan_pro", isActive: true, name: "Pro", slug: "pro", priceCents: 2900, currency: "USD", billingInterval: "month", stripePriceId: "price_pro_month" },
    plan_pro_yearly: { id: "plan_pro_yearly", isActive: true, name: "Pro", slug: "pro-yearly", priceCents: 27840, currency: "USD", billingInterval: "year", stripePriceId: "price_pro_year" },
    plan_studio: { id: "plan_studio", isActive: true, name: "Studio", slug: "studio", priceCents: 6900, currency: "USD", billingInterval: "month", stripePriceId: "price_studio_month" },
  };

  /** Our `subscriptions` row for a workspace paying for Pro monthly through `sub_live`. */
  const payingRow = (overrides: Record<string, any> = {}) => ({
    id: "row_1",
    workspaceId: "ws_1",
    planId: "plan_pro",
    status: "active",
    paymentProviderSubId: "sub_live",
    paymentProviderCustId: "cus_1",
    ...overrides,
  });

  /** A Stripe subscription with one item billing `priceId`. */
  const stripeSubscription = (priceId: string, overrides: Record<string, any> = {}) => ({
    id: "sub_live",
    status: "active",
    customer: "cus_1",
    metadata: { workspace_id: "ws_1", plan_id: "plan_pro" },
    items: {
      data: [{ id: "si_1", price: { id: priceId, recurring: { interval: priceId.endsWith("_year") ? "year" : "month" } } }],
    },
    latest_invoice: null,
    ...overrides,
  });

  const usePlansAndPayingWorkspace = () => {
    planRepo.findById.mockImplementation(async (id: string) => plans[id] ?? null);
    planRepo.listAllPlans.mockResolvedValue(Object.values(plans));
    subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow());
    subscriptionRepo.listAllSubscriptions = vi.fn().mockResolvedValue([payingRow()]);
    subscriptionRepo.update = vi.fn().mockResolvedValue({});
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_pro_month"));
    stripe.subscriptions.update = vi.fn(async (_id: string, params: any) =>
      stripeSubscription(params.items[0].price, { metadata: { workspace_id: "ws_1", ...params.metadata } })
    );
    stripe.checkout.sessions.create = vi.fn().mockResolvedValue({ url: "https://checkout.test/cs_1", livemode: true });
    stripe.checkout.sessions.list = vi.fn().mockResolvedValue({ data: [] });
    stripe.checkout.sessions.expire = vi.fn().mockResolvedValue({});
    stripe.customers.create = vi.fn().mockResolvedValue({ id: "cus_new" });
    subscriptionService.markPastDue = vi.fn().mockResolvedValue(undefined);
    subscriptionService.cancelSubscription = vi.fn().mockResolvedValue({});
  };

  describe("changePlan", () => {
    const request = (planId: string, extra: Record<string, any> = {}) => ({
      workspaceId: "ws_1",
      workspaceSlug: "ws-1",
      userId: "owner_1",
      userEmail: "owner@example.test",
      planId,
      origin: "https://app.test",
      ...extra,
    });

    beforeEach(usePlansAndPayingWorkspace);

    it("upgrades a paying workspace by switching its subscription, after the user confirms", async () => {
      const asked = await service.changePlan(request("plan_studio"), subscriptionService);

      expect(asked).toEqual({ action: "confirm", url: null, planName: "Studio", intervalChange: false });
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();

      const result = await service.changePlan(request("plan_studio", { confirmed: true }), subscriptionService);

      expect(result).toMatchObject({ action: "updated", url: null, planName: "Studio" });
      expect(stripe.subscriptions.update).toHaveBeenCalledTimes(1);
      expect(stripe.subscriptions.update).toHaveBeenCalledWith(
        "sub_live",
        expect.objectContaining({
          items: [{ id: "si_1", price: "price_studio_month" }],
          proration_behavior: "create_prorations",
          metadata: { workspace_id: "ws_1", plan_id: "plan_studio" },
        })
      );
      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_studio", "sub_live", "cus_1", expect.anything());
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("downgrades a paying workspace on the same subscription", async () => {
      const result = await service.changePlan(request("plan_basic", { confirmed: true }), subscriptionService);

      expect(result).toMatchObject({ action: "updated", url: null, planName: "Basic" });
      expect(stripe.subscriptions.update).toHaveBeenCalledWith(
        "sub_live",
        expect.objectContaining({
          items: [{ id: "si_1", price: "price_basic_month" }],
          proration_behavior: "create_prorations",
          metadata: { workspace_id: "ws_1", plan_id: "plan_basic" },
        })
      );
      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_basic", "sub_live", "cus_1", expect.anything());
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("switches a paying workspace from monthly to yearly on the same subscription", async () => {
      const asked = await service.changePlan(request("plan_pro_yearly"), subscriptionService);
      expect(asked).toEqual({ action: "confirm", url: null, planName: "Pro", intervalChange: true });

      const result = await service.changePlan(request("plan_pro_yearly", { confirmed: true }), subscriptionService);

      expect(result).toMatchObject({ action: "updated", url: null, planName: "Pro" });
      expect(stripe.subscriptions.update).toHaveBeenCalledTimes(1);
      expect(stripe.subscriptions.update).toHaveBeenCalledWith(
        "sub_live",
        expect.objectContaining({
          items: [{ id: "si_1", price: "price_pro_year" }],
          proration_behavior: "create_prorations",
          metadata: { workspace_id: "ws_1", plan_id: "plan_pro_yearly" },
        })
      );
      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_pro_yearly", "sub_live", "cus_1", expect.anything());
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("sends a first purchase through Checkout", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(
        payingRow({ planId: "plan_starter", status: "trialing", paymentProviderSubId: null })
      );

      const result = await service.changePlan(request("plan_pro"), subscriptionService);

      expect(result).toEqual({ action: "checkout", url: "https://checkout.test/cs_1", livemode: true });
      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "subscription",
          customer: "cus_1",
          line_items: [{ price: "price_pro_month", quantity: 1 }],
          // The waitlist email promises FOUNDER50, which is entered on Stripe's page.
          allow_promotion_codes: true,
          subscription_data: {
            metadata: expect.objectContaining({ workspace_id: "ws_1", plan_id: "plan_pro" }),
          },
        })
      );
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    describe("with older checkouts still open", () => {
      const refused = Object.assign(new Error("Only Checkout Sessions with a status in [open] can be expired."), {
        code: "invalid_request_error",
      });

      beforeEach(() => {
        subscriptionRepo.findByWorkspaceId.mockResolvedValue(
          payingRow({ planId: "plan_starter", status: "trialing", paymentProviderSubId: null })
        );
        stripe.checkout.sessions.list.mockResolvedValue({
          data: [
            { id: "cs_plan_1", metadata: { plan_id: "plan_pro" } },
            { id: "cs_silo", metadata: { type: "silo_addon" } },
            { id: "cs_storage", metadata: { type: "storage_addon" } },
            { id: "cs_plan_2", metadata: { plan_id: "plan_studio" } },
          ],
        });
      });

      it("closes the plan ones before opening a new one, and leaves add-ons open", async () => {
        const result = await service.changePlan(request("plan_pro"), subscriptionService);

        expect(result.action).toBe("checkout");
        expect(stripe.checkout.sessions.list).toHaveBeenCalledWith(
          expect.objectContaining({ customer: "cus_1", status: "open" })
        );
        expect(stripe.checkout.sessions.expire.mock.calls).toEqual([["cs_plan_1"], ["cs_plan_2"]]);
        expect(Math.max(...stripe.checkout.sessions.expire.mock.invocationCallOrder)).toBeLessThan(
          stripe.checkout.sessions.create.mock.invocationCallOrder[0]
        );
      });

      it("opens nothing new when one of them has just been paid", async () => {
        stripe.checkout.sessions.expire.mockRejectedValueOnce(refused);
        stripe.checkout.sessions.retrieve.mockResolvedValue({ id: "cs_plan_1", status: "complete" });

        await expect(service.changePlan(request("plan_pro"), subscriptionService)).rejects.toMatchObject({
          message: "A payment is already going through. Refresh this page in a minute.",
          statusCode: 409,
        });
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      });

      it("opens nothing new when a subscription appeared since the first check", async () => {
        stripe.subscriptions.list
          .mockResolvedValueOnce({ data: [] })
          .mockResolvedValueOnce({ data: [stripeSubscription("price_pro_month")] });

        await expect(service.changePlan(request("plan_pro"), subscriptionService)).rejects.toThrow(/already going through/);
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      });

      it("carries on when one ran out by itself, and stops when Stripe can't close it", async () => {
        stripe.checkout.sessions.expire.mockRejectedValueOnce(refused);
        stripe.checkout.sessions.retrieve.mockResolvedValueOnce({ status: "expired" });
        expect((await service.changePlan(request("plan_pro"), subscriptionService)).action).toBe("checkout");

        stripe.checkout.sessions.create.mockClear();
        stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error("Stripe is down"));
        stripe.checkout.sessions.retrieve.mockResolvedValueOnce({ status: "open" });
        await expect(service.changePlan(request("plan_pro"), subscriptionService)).rejects.toThrow("Stripe is down");
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      });
    });

    it("uses Checkout again once the workspace's subscription has ended", async () => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_pro_month", { status: "canceled" }));

      const result = await service.changePlan(request("plan_pro"), subscriptionService);

      expect(result.action).toBe("checkout");
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    });

    it("uses Checkout when Stripe no longer has the subscription", async () => {
      stripe.subscriptions.retrieve.mockRejectedValue(
        Object.assign(new Error("No such subscription: 'sub_live'"), { code: "resource_missing" })
      );

      const result = await service.changePlan(request("plan_studio"), subscriptionService);

      expect(result.action).toBe("checkout");
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    });

    it("never asks Stripe about the mock ids left by old test data", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(
        payingRow({ paymentProviderSubId: "sub_mock_123", paymentProviderCustId: "cus_test_mock_123" })
      );

      const result = await service.changePlan(request("plan_pro"), subscriptionService);

      expect(result.action).toBe("checkout");
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_new" }));
    });

    it("does not open a second subscription when Stripe cannot be reached", async () => {
      stripe.subscriptions.retrieve.mockRejectedValue(new Error("Connection to Stripe reset"));

      await expect(service.changePlan(request("plan_studio"), subscriptionService)).rejects.toThrow(
        "Connection to Stripe reset"
      );
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("does not open a second subscription while the current one is past due", async () => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_pro_month", { status: "past_due" }));

      await expect(
        service.changePlan(request("plan_studio", { confirmed: true }), subscriptionService)
      ).rejects.toThrow(/payment issue/);
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
    });

    it("keeps the current plan until Stripe has been paid for the switch", async () => {
      stripe.subscriptions.update.mockResolvedValue(
        stripeSubscription("price_pro_year", {
          status: "past_due",
          latest_invoice: { id: "in_1", status: "open", hosted_invoice_url: "https://invoice.test/in_1" },
        })
      );

      const result = await service.changePlan(request("plan_pro_yearly", { confirmed: true }), subscriptionService);

      expect(result).toEqual({ action: "payment_required", url: "https://invoice.test/in_1", planName: "Pro" });
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it("only brings our record up to date when Stripe already bills the chosen plan", async () => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_studio_month"));

      const result = await service.changePlan(request("plan_studio"), subscriptionService);

      expect(result).toMatchObject({ action: "updated", url: null, planName: "Studio" });
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_studio", "sub_live", "cus_1", expect.anything());
    });

    it("does not guess which item to change on a subscription with several", async () => {
      const sub = stripeSubscription("price_pro_month");
      sub.items.data.push({ id: "si_2", price: { id: "price_extra", recurring: { interval: "month" } } });
      stripe.subscriptions.retrieve.mockResolvedValue(sub);

      await expect(
        service.changePlan(request("plan_studio", { confirmed: true }), subscriptionService)
      ).rejects.toThrow(/more than one item/);
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("refuses members who cannot manage billing before calling Stripe", async () => {
      memberRepo.findByWorkspaceAndUserId.mockResolvedValue({ role: "editor" });

      await expect(
        service.changePlan(request("plan_studio", { userId: "editor_1", confirmed: true }), subscriptionService)
      ).rejects.toThrow(/Permission denied/);
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
      expect(stripe.subscriptions.update).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });
  });

  describe("applySubscriptionUpdate", () => {
    beforeEach(usePlansAndPayingWorkspace);

    it("applies the plan Stripe bills now, not the stale copy in a late event", async () => {
      // A retried event from before the switch to Studio still carries the Pro price.
      const lateEvent = stripeSubscription("price_pro_month");
      stripe.subscriptions.retrieve.mockResolvedValue(
        stripeSubscription("price_studio_month", { metadata: { workspace_id: "ws_1", plan_id: "plan_studio" } })
      );

      const result = await service.applySubscriptionUpdate(lateEvent as any, subscriptionService);

      expect(result).toMatchObject({ applied: true, workspaceId: "ws_1" });
      expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith("sub_live");
      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_studio", "sub_live", "cus_1", expect.anything());
    });

    it("ignores a subscription the workspace no longer pays through", async () => {
      // e.g. the older of two subscriptions opened before plan changes stayed on one subscription
      const replaced = stripeSubscription("price_basic_month", {
        id: "sub_old",
        metadata: { workspace_id: "ws_1", plan_id: "plan_basic" },
      });

      const result = await service.applySubscriptionUpdate(replaced as any, subscriptionService);

      expect(result).toEqual({ applied: false, workspaceId: "ws_1", reason: "not_current" });
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it("lets a new subscription take over once the old one has ended", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ status: "canceled", paymentProviderSubId: "sub_old" }));
      const renewed = stripeSubscription("price_pro_month", { id: "sub_new" });
      stripe.subscriptions.retrieve.mockResolvedValue(renewed);

      const result = await service.applySubscriptionUpdate(renewed as any, subscriptionService);

      expect(result).toMatchObject({ applied: true, workspaceId: "ws_1" });
      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_pro", "sub_new", "cus_1", expect.anything());
    });

    it("never treats the storage add-on as the plan subscription", async () => {
      const addon = stripeSubscription("price_storage_adhoc", {
        id: "sub_addon",
        metadata: { workspace_id: "ws_1", type: "storage_addon" },
      });

      const result = await service.applySubscriptionUpdate(addon as any, subscriptionService);

      expect(result).toMatchObject({ applied: false });
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it("grants nothing for a subscription that is no longer active", async () => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_studio_month", { status: "past_due" }));

      const result = await service.applySubscriptionUpdate(
        stripeSubscription("price_studio_month") as any,
        subscriptionService
      );

      expect(result).toEqual({ applied: false, workspaceId: "ws_1", reason: "inactive" });
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it.each(["incomplete", "incomplete_expired", "past_due", "unpaid", "canceled", "paused"])(
      "never grants a plan for a %s subscription",
      async (status) => {
        subscriptionRepo.findByWorkspaceId.mockResolvedValue({ id: "row_1", workspaceId: "ws_1", status: "active" });
        stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_studio_month", { status }));

        await service.applySubscriptionUpdate(stripeSubscription("price_studio_month") as any, subscriptionService);

        expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
        // Not the subscription the workspace pays through: it takes nothing away either.
        expect(subscriptionService.cancelSubscription).not.toHaveBeenCalled();
        expect(subscriptionService.markPastDue).not.toHaveBeenCalled();
      }
    );

    it.each([
      ["past_due", 1, 0],
      ["unpaid", 0, 1],
      ["canceled", 0, 1],
      ["incomplete_expired", 0, 1],
      ["paused", 0, 1],
      ["incomplete", 0, 0],
    ])("records that the current subscription is %s", async (status, pastDue, canceled) => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_pro_month", { status }));
      await service.applySubscriptionUpdate(stripeSubscription("price_pro_month") as any, subscriptionService);
      expect(subscriptionService.markPastDue).toHaveBeenCalledTimes(pastDue);
      expect(subscriptionService.cancelSubscription).toHaveBeenCalledTimes(canceled);
    });

    it("doesn't restore a lapsed plan through a past-due event", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ status: "canceled" }));
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_pro_month", { status: "past_due" }));
      await service.applySubscriptionUpdate(stripeSubscription("price_pro_month") as any, subscriptionService);
      expect(subscriptionService.markPastDue).not.toHaveBeenCalled();
    });

    it("keeps another subscription from taking over during the grace period", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ status: "past_due" }));
      const other = stripeSubscription("price_basic_month", { id: "sub_old" });
      expect(await service.applySubscriptionUpdate(other as any, subscriptionService)).toMatchObject({ reason: "not_current" });
    });

    it.each([
      ["on the subscription", { current_period_end: 1900000000 }],
      ["on its item", { items: { data: [{ id: "si_1", price: { id: "price_pro_month" }, current_period_end: 1900000000 }] } }],
    ])("stores Stripe's period end (%s)", async (_label, extra) => {
      const sub = stripeSubscription("price_pro_month", extra);
      stripe.subscriptions.retrieve.mockResolvedValue(sub);
      await service.applySubscriptionUpdate(sub as any, subscriptionService);
      expect(subscriptionService.upgradePlan.mock.calls[0][4]).toMatchObject({
        status: "active",
        currentPeriodEnd: new Date(1900000000 * 1000).toISOString(),
      });
    });

    it("keeps what it recorded over stale metadata when the billed price has been replaced", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ planId: "plan_basic" }));
      const sub = stripeSubscription("price_basic_OLD", { metadata: { workspace_id: "ws_1", plan_id: "plan_studio" } });
      stripe.subscriptions.retrieve.mockResolvedValue(sub);
      await service.applySubscriptionUpdate(sub as any, subscriptionService);
      expect(subscriptionService.upgradePlan.mock.calls[0][1]).toBe("plan_basic");
    });

    it("follows the billed price when metadata.plan_id is stale", async () => {
      // The price was changed in the Stripe Dashboard, which leaves our metadata alone.
      const changedInDashboard = stripeSubscription("price_studio_month");
      stripe.subscriptions.retrieve.mockResolvedValue(changedInDashboard);

      await service.applySubscriptionUpdate(changedInDashboard as any, subscriptionService);

      expect(subscriptionService.upgradePlan).toHaveBeenCalledWith("ws_1", "plan_studio", "sub_live", "cus_1", expect.anything());
    });

    it("matches a subscription without workspace metadata by its id, not its customer", async () => {
      const sameCustomerOtherSub = stripeSubscription("price_basic_month", { id: "sub_unknown", metadata: {} });

      const ignored = await service.applySubscriptionUpdate(sameCustomerOtherSub as any, subscriptionService);
      expect(ignored).toEqual({ applied: false, reason: "unknown_workspace" });

      const ours = stripeSubscription("price_pro_month", { metadata: {} });
      const applied = await service.applySubscriptionUpdate(ours as any, subscriptionService);
      expect(applied).toMatchObject({ applied: true, workspaceId: "ws_1" });
      expect(subscriptionService.upgradePlan).toHaveBeenCalledTimes(1);
    });
  });

  describe("applyCompletedCheckout", () => {
    const session = (extra: Record<string, any> = {}) =>
      ({ id: "cs_1", client_reference_id: "ws_1", subscription: "sub_live", customer: "cus_1", metadata: { plan_id: "plan_pro" }, ...extra }) as any;
    beforeEach(usePlansAndPayingWorkspace);

    it("applies each session once, however often Stripe delivers it", async () => {
      expect(await service.applyCompletedCheckout(session(), subscriptionService)).toMatchObject({ applied: true });
      expect(await service.applyCompletedCheckout(session(), subscriptionService)).toMatchObject({ reason: "duplicate" });
      expect(subscriptionService.upgradePlan).toHaveBeenCalledTimes(1);
    });

    it.each(["incomplete", "past_due", "unpaid", "canceled"])("grants nothing for a %s subscription", async (status) => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_studio_month", { status }));
      expect(await service.applyCompletedCheckout(session(), subscriptionService)).toMatchObject({ reason: "inactive" });
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it("follows the billed price, not the session's plan id", async () => {
      stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription("price_basic_month"));
      await service.applyCompletedCheckout(session({ metadata: { plan_id: "plan_studio" } }), subscriptionService);
      expect(subscriptionService.upgradePlan.mock.calls[0][1]).toBe("plan_basic");
    });

    it("leaves the plan alone for the storage add-on", async () => {
      const result = await service.applyCompletedCheckout(session({ metadata: { type: "storage_addon" } }), subscriptionService);
      expect(result.applied).toBe(false);
      expect(subscriptionService.upgradePlan).not.toHaveBeenCalled();
    });

    it("can be retried when saving fails", async () => {
      subscriptionService.upgradePlan.mockRejectedValueOnce(new Error("db down"));
      await expect(service.applyCompletedCheckout(session(), subscriptionService)).rejects.toThrow("db down");
      expect(await service.applyCompletedCheckout(session(), subscriptionService)).toMatchObject({ applied: true });
    });

    it("gives the success page the purchase to report, on a reload too", async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue({
        ...session(), status: "complete", payment_status: "paid", livemode: true, amount_total: 5900, currency: "usd",
      });
      for (let visit = 0; visit < 2; visit++) {
        expect(await service.syncCheckoutSession("cs_1", subscriptionService)).toMatchObject({
          success: true, workspaceId: "ws_1", purchase: { eventId: "pur_cs_1", value: 59, currency: "USD" },
        });
      }
    });

    it("works after the success page already applied the session", async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue({ ...session(), status: "complete", payment_status: "paid" });
      await service.syncCheckoutSession("cs_1", subscriptionService);
      expect(await service.applyCompletedCheckout(session(), subscriptionService)).toMatchObject({ applied: true });
      expect(subscriptionService.recordInvoice).not.toHaveBeenCalled();
    });
  });

  describe("buying safely", () => {
    const buy = (planId: string) =>
      service.changePlan({ workspaceId: "ws_1", userId: "owner_1", planId, origin: "https://app.test" }, subscriptionService);
    beforeEach(usePlansAndPayingWorkspace);

    it.each([
      ["retired", { isActive: false }],
      ["scratch", { slug: "test3" }],
      ["yearly scratch", { slug: "test-yearly" }],
      ["free", { priceCents: 0 }],
    ])("refuses a %s plan before asking Stripe", async (_label, extra) => {
      planRepo.findById.mockResolvedValue({ ...plans.plan_studio, ...extra });
      await expect(buy("plan_studio")).rejects.toThrow(/not available/);
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    });

    it("finds a subscription our record doesn't know yet, instead of selling a second one", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ paymentProviderSubId: null, status: "trialing" }));
      stripe.subscriptions.list.mockResolvedValue({ data: [stripeSubscription("price_pro_month")] });
      expect((await buy("plan_studio")).action).toBe("confirm");
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("doesn't take the storage add-on for the plan", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ paymentProviderSubId: null }));
      stripe.subscriptions.list.mockResolvedValue({
        data: [stripeSubscription("price_addon", { metadata: { type: "storage_addon" } })],
      });
      expect((await buy("plan_studio")).action).toBe("checkout");
    });

    it("doesn't replace the customer because Stripe couldn't be reached", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ paymentProviderSubId: null }));
      stripe.customers.retrieve.mockRejectedValue(new Error("network"));
      await expect(buy("plan_studio")).rejects.toThrow("network");
      expect(stripe.customers.create).not.toHaveBeenCalled();
    });
  });

  describe("ending everything a workspace pays for", () => {
    beforeEach(() => {
      usePlansAndPayingWorkspace();
      stripe.checkout.sessions.list = vi.fn().mockResolvedValue({ data: [{ id: "cs_open" }] });
      stripe.checkout.sessions.expire = vi.fn().mockResolvedValue({});
      stripe.subscriptions.cancel = vi.fn().mockResolvedValue({});
    });

    it("cancels the plan and the add-ons, over every page, and expires open checkouts", async () => {
      stripe.subscriptions.list
        .mockResolvedValueOnce({ data: [{ id: "sub_1", status: "active" }, { id: "sub_2", status: "canceled" }], has_more: true })
        .mockResolvedValueOnce({ data: [{ id: "sub_3", status: "unpaid" }, { id: "sub_4", status: "incomplete" }], has_more: false });
      expect(await service.cancelAllForWorkspace("ws_1")).toEqual({ cancelled: 3 });
      expect(stripe.subscriptions.cancel.mock.calls.map((c: any) => c[0])).toEqual(["sub_1", "sub_3", "sub_4"]);
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith("cs_open");
    });

    it("throws when Stripe can't confirm it", async () => {
      stripe.subscriptions.list.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
      stripe.subscriptions.cancel.mockRejectedValue(new Error("network"));
      await expect(service.cancelAllForWorkspace("ws_1")).rejects.toThrow("network");
    });

    it("has nothing to end for a workspace that never paid", async () => {
      subscriptionRepo.findByWorkspaceId.mockResolvedValue(payingRow({ paymentProviderCustId: null }));
      expect(await service.cancelAllForWorkspace("ws_1")).toEqual({ cancelled: 0 });
      expect(stripe.subscriptions.list).not.toHaveBeenCalled();
    });
  });

  it("records a paid invoice once, and again only after a failure", async () => {
    const record = vi.fn().mockRejectedValueOnce(new Error("db down")).mockResolvedValue(undefined);
    await expect(service.oncePerInvoice("in_1", "ws_1", record)).rejects.toThrow("db down");
    expect(await service.oncePerInvoice("in_1", "ws_1", record)).toBe(true);
    expect(await service.oncePerInvoice("in_1", "ws_1", record)).toBe(false);
    expect(record).toHaveBeenCalledTimes(2);
  });

  describe("applySubscriptionDeleted", () => {
    beforeEach(usePlansAndPayingWorkspace);

    it("cancels the plan when the workspace's subscription is deleted", async () => {
      const result = await service.applySubscriptionDeleted(
        stripeSubscription("price_pro_month", { status: "canceled" }) as any,
        subscriptionService
      );

      expect(result).toMatchObject({ applied: true, workspaceId: "ws_1" });
      expect(subscriptionService.cancelSubscription).toHaveBeenCalledWith("ws_1");
    });

    it("keeps the plan when a replaced subscription or the storage add-on is deleted", async () => {
      const replaced = stripeSubscription("price_basic_month", { id: "sub_old", status: "canceled" });
      const addon = stripeSubscription("price_storage_adhoc", {
        id: "sub_addon",
        status: "canceled",
        metadata: { workspace_id: "ws_1", type: "storage_addon" },
      });

      expect(await service.applySubscriptionDeleted(replaced as any, subscriptionService)).toEqual({
        applied: false,
        workspaceId: "ws_1",
        reason: "not_current",
      });
      expect(await service.applySubscriptionDeleted(addon as any, subscriptionService)).toMatchObject({ applied: false });
      expect(subscriptionService.cancelSubscription).not.toHaveBeenCalled();
    });
  });
});
