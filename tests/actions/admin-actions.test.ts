import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as adminContext from "@/core/admin/context";
import {
  banUserAction,
  createClientAccountAction,
  createPlanAction,
  createYearlyPlanAction,
  deletePlanAction,
  searchAdminAction,
  suspendWorkspaceAction,
  unsuspendWorkspaceAction,
  resetUserTwoFactorAction,
  savePlanTierAction,
  sendSetupLinkAction,
  signOutUserEverywhereAction,
  unbanUserAction,
  updateDemoRoomAction,
  updatePlanAction,
  updateUserRoleAction,
  updateWorkspaceFeaturesAction,
  updateWorkspacePlanAction,
} from "@/app/actions/admin";

/**
 * Platform-admin actions (app/actions/admin.ts) on createPlatformAdminAction(): a reason is
 * required, every attempt is audited, and the guard rails hold.
 */

const ADMIN = "00000000-0000-4000-8000-0000000000f1";
const OTHER_USER = "00000000-0000-4000-8000-0000000000f2";
const WS = "10000000-0000-4000-8000-00000000000a";
const PLAN = "20000000-0000-4000-8000-000000000002";
const STARTER = "20000000-0000-4000-8000-000000000001";
const DEMO_DELIVERY = "30000000-0000-4000-8000-0000000000d1";
const DEMO_TOKEN = "share_token_demo_room_01";
const NEW_USER = "00000000-0000-4000-8000-0000000000c1";
const NEW_WS = "10000000-0000-4000-8000-0000000000c1";
const SETUP_TOKEN = `${NEW_USER}.${"s".repeat(43)}`;
const SETUP_EXPIRES = "2026-11-23T12:00:00.000Z";

let record: ReturnType<typeof vi.fn>;
let services: any;
let sessionServices: any;
let readModel: any;
let userControls: any;
let workspaceControls: any;

beforeEach(() => {
  vi.restoreAllMocks();
  record = vi.fn().mockResolvedValue(undefined);
  services = {
    workspace: {
      getWorkspaceById: vi.fn().mockResolvedValue({ id: WS, brandName: "Studio A" }),
      getWorkspaceByOwnerId: vi.fn().mockResolvedValue({ id: NEW_WS, brandName: "Karim Benali", slug: "karim-benali" }),
      renameNewWorkspace: vi.fn(async (id: string, brandName: string) => ({ id, brandName, slug: "benali-films" })),
    },
    notification: {
      sendAccountSetupEmail: vi.fn().mockResolvedValue({ success: true, log: { id: "log_1" } }),
    },
    subscription: {
      getFeatureOverrides: vi.fn().mockResolvedValue({ storage_gb: 500, watermark: false, junk_key: 1 }),
      updateWorkspaceFeatures: vi.fn(async (workspaceId: string, features: object) => ({ workspaceId, features, updatedAt: "" })),
      getSubscription: vi.fn().mockResolvedValue({ planId: STARTER, status: "active", paymentProviderSubId: null }),
      getPlanById: vi.fn().mockResolvedValue({ id: PLAN, name: "Pro", slug: "pro", priceCents: 3900, stripePriceId: null, isActive: true }),
      adminChangeWorkspacePlan: vi.fn().mockResolvedValue({ id: "sub_1", planId: PLAN, status: "active" }),
      updatePlan: vi.fn(async (id: string, changes: object) => ({ id, name: "Pro", priceCents: 3900, ...changes })),
      deletePlan: vi.fn().mockResolvedValue({ action: "deleted", message: "Deleted." }),
      getPlanBySlug: vi.fn().mockResolvedValue(null),
      createPlan: vi.fn(async (data: object) => ({ id: "plan_yearly", isActive: true, ...data })),
    },
    stripe: {
      archiveStripeProductAndPrice: vi.fn().mockResolvedValue(undefined),
      createStripeProductAndPrice: vi.fn().mockResolvedValue({ stripePriceId: "price_yearly", stripeProductId: "prod_yearly" }),
      replaceStripePrice: vi.fn().mockResolvedValue("price_new"),
      renameStripeProduct: vi.fn().mockResolvedValue(true),
    },
    profile: { updatePlatformRole: vi.fn() },
    waitlist: { allowSignup: vi.fn().mockResolvedValue(undefined) },
    delivery: {
      getDeliveryByShareToken: vi.fn(async (token: string) =>
        token === DEMO_TOKEN ? { id: DEMO_DELIVERY, title: "Aisha & Omar", shareToken: DEMO_TOKEN } : null
      ),
    },
    siteSettings: {
      get: vi.fn().mockResolvedValue({ deliveryId: null, showOnLanding: false }),
      set: vi.fn(async (_key: string, value: object) => ({ value, updatedAt: "2026-11-15T12:00:00Z", updatedBy: ADMIN })),
    },
  };
  sessionServices = {
    profile: { updatePlatformRole: vi.fn(async (id: string, role: string) => ({ id, platformRole: role })) },
  };
  readModel = {
    getWorkspace: vi.fn().mockResolvedValue({ id: WS, brandName: "Studio A", slug: "studio-a", suspendedAt: null, suspendedReason: null }),
    search: vi.fn().mockResolvedValue({ workspaces: [{ id: WS, name: "Studio A", slug: "studio-a", ownerEmail: null }], users: [], deliveries: [] }),
    getUser: vi.fn().mockResolvedValue({ id: OTHER_USER, email: "other@test", platformRole: "user", bannedUntil: null, mfaEnabled: true }),
  };
  workspaceControls = {
    suspend: vi.fn().mockResolvedValue({ suspendedAt: "2026-11-13T12:00:00Z" }),
    unsuspend: vi.fn().mockResolvedValue(undefined),
  };
  userControls = {
    signOutEverywhere: vi.fn().mockResolvedValue({ revokedDevices: 2, endedLogins: 3 }),
    ban: vi.fn().mockResolvedValue({ bannedUntil: "2026-11-20T00:00:00Z", revokedDevices: 2, endedLogins: 3 }),
    unban: vi.fn().mockResolvedValue(undefined),
    resetTwoFactor: vi.fn().mockResolvedValue({ removedFactors: 1, revokedDevices: 2, endedLogins: 3 }),
    createClientAccount: vi.fn().mockResolvedValue({ userId: NEW_USER, token: SETUP_TOKEN, expiresAt: SETUP_EXPIRES }),
    issueSetupLink: vi.fn().mockResolvedValue({ token: SETUP_TOKEN, expiresAt: SETUP_EXPIRES }),
  };
  vi.spyOn(adminContext, "getPlatformAdminServices").mockResolvedValue({
    user: { id: ADMIN, email: "admin@test" },
    profile: { platformRole: "admin" },
    services,
    sessionServices,
    readModel,
    userControls,
    workspaceControls,
    audit: { record },
  } as any);
});

const lastAudit = () => record.mock.calls.at(-1)?.[0];

describe("every admin action", () => {
  it("needs a reason, and runs nothing without one", async () => {
    const result = await updateWorkspaceFeaturesAction({ workspaceId: WS, set: { storage_gb: 1000 } });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/why/i);
    expect(services.subscription.updateWorkspaceFeatures).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("is refused without the platform-admin check, and records nothing", async () => {
    vi.spyOn(adminContext, "getPlatformAdminServices").mockRejectedValue(
      new Error("Forbidden: Two-factor verification is required for platform admins.")
    );
    const result = await updateWorkspaceFeaturesAction({ workspaceId: WS, set: { storage_gb: 1000 }, reason: "Customer asked" });
    expect(result).toEqual({ success: false, error: "Forbidden: Two-factor verification is required for platform admins." });
    expect(record).not.toHaveBeenCalled();
  });

  it("still succeeds when the audit write fails (the change has happened), and logs it", async () => {
    record.mockRejectedValue(new Error("database unavailable"));
    const result = await updateWorkspaceFeaturesAction({ workspaceId: WS, set: { storage_gb: 1000 }, reason: "Customer asked" });
    expect(result.success).toBe(true);
  });
});

describe("updateWorkspaceFeaturesAction", () => {
  it("merges into the existing overrides instead of replacing them, and records before and after", async () => {
    const result = await updateWorkspaceFeaturesAction({
      workspaceId: WS,
      set: { storage_gb: 1000 },
      remove: ["junk_key"],
      reason: "Agreed extra storage for the beta",
    });

    expect(result.success).toBe(true);
    expect(services.subscription.updateWorkspaceFeatures).toHaveBeenCalledWith(WS, { storage_gb: 1000, watermark: false });
    expect(lastAudit()).toMatchObject({
      action: "workspace.override_features",
      targetType: "workspace",
      targetId: WS,
      targetLabel: "Studio A",
      reason: "Agreed extra storage for the beta",
      outcome: "succeeded",
      changes: {
        before: { storage_gb: 500, watermark: false, junk_key: 1 },
        after: { storage_gb: 1000, watermark: false },
      },
    });
  });

  it("rejects unknown feature keys and values of the wrong type", async () => {
    const typo = await updateWorkspaceFeaturesAction({ workspaceId: WS, set: { storage_gbb: 1000 }, reason: "Customer asked" });
    expect(typo.success).toBe(false);
    const wrongType = await updateWorkspaceFeaturesAction({ workspaceId: WS, set: { storage_gb: "lots" }, reason: "Customer asked" });
    expect(wrongType.success).toBe(false);
    expect(services.subscription.updateWorkspaceFeatures).not.toHaveBeenCalled();
  });
});

describe("updateWorkspacePlanAction", () => {
  it("changes the plan of a workspace that isn't billed through Stripe", async () => {
    const result = await updateWorkspacePlanAction({ workspaceId: WS, planId: PLAN, reason: "Beta tester gets Pro" });
    expect(result.success).toBe(true);
    expect(services.subscription.adminChangeWorkspacePlan).toHaveBeenCalledWith(WS, PLAN, "active");
    expect(lastAudit()).toMatchObject({
      action: "workspace.change_plan",
      outcome: "succeeded",
      changes: { before: { planId: STARTER, status: "active" }, after: { planId: PLAN, planName: "Pro", status: "active" } },
    });
  });

  it("refuses Stripe-billed workspaces, whose change the webhook would overwrite, and records the attempt", async () => {
    services.subscription.getSubscription.mockResolvedValue({ planId: STARTER, status: "active", paymentProviderSubId: "sub_stripe" });
    const result = await updateWorkspacePlanAction({ workspaceId: WS, planId: PLAN, reason: "Upgrade them" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Stripe/);
    expect(services.subscription.adminChangeWorkspacePlan).not.toHaveBeenCalled();
    expect(lastAudit()).toMatchObject({ action: "workspace.change_plan", outcome: "failed", errorMessage: result.error });
  });
});

describe("updateUserRoleAction", () => {
  it("writes the role through the admin's own session, which the database trigger requires", async () => {
    const result = await updateUserRoleAction({ userId: OTHER_USER, role: "admin", reason: "New co-founder" });
    expect(result.success).toBe(true);
    expect(sessionServices.profile.updatePlatformRole).toHaveBeenCalledWith(OTHER_USER, "admin");
    expect(services.profile.updatePlatformRole).not.toHaveBeenCalled();
    expect(lastAudit()).toMatchObject({
      action: "user.change_role",
      targetLabel: "other@test",
      changes: { before: { platformRole: "user" }, after: { platformRole: "admin" } },
    });
  });

  it("won't let admins remove their own admin role", async () => {
    const result = await updateUserRoleAction({ userId: ADMIN, role: "user", reason: "Stepping back" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/your own admin role/);
    expect(sessionServices.profile.updatePlatformRole).not.toHaveBeenCalled();
  });
});

describe("plan actions", () => {
  it("refuse to change the price of a plan Stripe charges", async () => {
    services.subscription.getPlanById.mockResolvedValue({ id: PLAN, name: "Pro", slug: "pro", priceCents: 3900, stripePriceId: "price_1" });
    const result = await updatePlanAction({ planId: PLAN, priceCents: 4900, reason: "New pricing" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Stripe charges/);
    expect(services.subscription.updatePlan).not.toHaveBeenCalled();

    const rename = await updatePlanAction({ planId: PLAN, name: "Pro (2026)", reason: "Clearer name" });
    expect(rename.success).toBe(true);
    expect(services.subscription.updatePlan).toHaveBeenCalledWith(PLAN, { name: "Pro (2026)" });
  });

  it("edit a tier's monthly and yearly plans together", async () => {
    services.subscription.getPlanById.mockResolvedValue({ id: PLAN, name: "Pro", slug: "pro", billingInterval: "month", priceCents: 2900, stripePriceId: "price_1" });
    services.subscription.getPlanBySlug.mockResolvedValue({ id: "plan_yearly", slug: "pro-yearly", billingInterval: "year" });

    const result = await updatePlanAction({ planId: PLAN, name: "Pro+", reason: "Clearer name" });
    expect(result.success).toBe(true);
    expect(services.subscription.getPlanBySlug).toHaveBeenCalledWith("pro-yearly");
    expect(services.subscription.updatePlan).toHaveBeenCalledWith("plan_yearly", { name: "Pro+" });
    expect(lastAudit().changes.after).toMatchObject({ name: "Pro+", alsoUpdated: "pro-yearly" });
  });

  it("leave the other plan of the pair alone for changes they don't share, like archiving", async () => {
    services.subscription.getPlanById.mockResolvedValue({ id: PLAN, name: "Pro", slug: "pro", billingInterval: "month", priceCents: 2900, stripePriceId: "price_1" });
    const result = await updatePlanAction({ planId: PLAN, isActive: false, reason: "Retiring the tier" });
    expect(result.success).toBe(true);
    expect(services.subscription.getPlanBySlug).not.toHaveBeenCalled();
    expect(services.subscription.updatePlan).toHaveBeenCalledTimes(1);
  });

  it("refuse to delete the starter plan, before touching Stripe", async () => {
    services.subscription.getPlanById.mockResolvedValue({ id: STARTER, name: "Starter", slug: "starter", stripePriceId: "price_free" });
    const result = await deletePlanAction({ planId: STARTER, reason: "Cleaning up" });
    expect(result.success).toBe(false);
    expect(services.stripe.archiveStripeProductAndPrice).not.toHaveBeenCalled();
    expect(services.subscription.deletePlan).not.toHaveBeenCalled();
  });
});

describe("createYearlyPlanAction", () => {
  const PRO = {
    id: PLAN,
    name: "Pro",
    slug: "pro",
    priceCents: 2900,
    currency: "USD",
    billingInterval: "month",
    sortOrder: 3,
    isActive: true,
    stripePriceId: "price_pro",
    features: { storage_gb: 500, silo_archive: true },
  };

  it("creates a yearly Stripe price and the plan's yearly twin, with the same features", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);

    const result = await createYearlyPlanAction({ planId: PLAN, yearlyPriceUsd: 261, reason: "Launch yearly billing" });
    expect(result.success).toBe(true);
    expect(services.stripe.createStripeProductAndPrice).toHaveBeenCalledWith({
      name: "Pro (yearly)",
      priceCents: 26100,
      currency: "USD",
      billingInterval: "year",
    });
    expect(services.subscription.createPlan).toHaveBeenCalledWith({
      name: "Pro",
      slug: "pro-yearly",
      priceCents: 26100,
      currency: "USD",
      billingInterval: "year",
      sortOrder: 3,
      stripePriceId: "price_yearly",
      features: PRO.features,
    });
    expect(lastAudit()).toMatchObject({ action: "plan.add_yearly", targetLabel: "Pro", outcome: "succeeded" });
  });

  it("refuses a yearly price that saves nothing, before touching Stripe", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    const result = await createYearlyPlanAction({ planId: PLAN, yearlyPriceUsd: 348, reason: "Launch yearly billing" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/twelve monthly payments/);
    expect(services.stripe.createStripeProductAndPrice).not.toHaveBeenCalled();
  });

  it("refuses a second yearly price, a free plan and a plan that's yearly already", async () => {
    const reason = "Launch yearly billing";
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue({ id: "plan_yearly", slug: "pro-yearly", billingInterval: "year" });
    expect((await createYearlyPlanAction({ planId: PLAN, yearlyPriceUsd: 261, reason })).error).toMatch(/yearly price already/);

    services.subscription.getPlanById.mockResolvedValue({ ...PRO, slug: "starter", priceCents: 0 });
    expect((await createYearlyPlanAction({ planId: PLAN, yearlyPriceUsd: 10, reason })).error).toMatch(/Free plans/);

    services.subscription.getPlanById.mockResolvedValue({ ...PRO, slug: "pro-yearly", billingInterval: "year" });
    expect((await createYearlyPlanAction({ planId: PLAN, yearlyPriceUsd: 200, reason })).error).toMatch(/billed yearly already/);

    expect(services.stripe.createStripeProductAndPrice).not.toHaveBeenCalled();
    expect(services.subscription.createPlan).not.toHaveBeenCalled();
  });
});

describe("plan editor (createPlanAction, savePlanTierAction)", () => {
  const FEATURES = {
    storage_gb: 500,
    client_links: -1,
    share_links_per_delivery: -1,
    portfolio_videos: -1,
    team_seats: 1,
    languages: ["ar", "en"] as Array<"ar" | "en">,
    whatsapp_delivery: true,
    password_protected: true,
    silo_archive: true,
  };
  const PRO = {
    id: PLAN,
    name: "Pro",
    slug: "pro",
    priceCents: 2900,
    currency: "USD",
    billingInterval: "month",
    sortOrder: 3,
    isActive: true,
    stripePriceId: "price_pro",
    features: { storage_gb: 500 },
  };
  const PRO_YEARLY = { ...PRO, id: "plan_yearly", slug: "pro-yearly", billingInterval: "year", priceCents: 26100, stripePriceId: "price_pro_yr" };
  const tierInput = { planId: PLAN, name: "Pro", priceUsd: 29, yearlyPriceUsd: 261, sortOrder: 3, isActive: true, features: FEATURES, reason: "Pricing update" };

  it("creates a plan with every feature, and its yearly twin", async () => {
    const result = await createPlanAction({
      name: "Agency",
      slug: "agency",
      priceUsd: 99,
      yearlyPriceUsd: 900,
      sortOrder: 6,
      isActive: true,
      features: FEATURES,
      reason: "New agency tier",
    });
    expect(result.success).toBe(true);
    expect(services.subscription.createPlan).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "agency", priceCents: 9900, billingInterval: "month", sortOrder: 6, features: FEATURES })
    );
    expect(services.subscription.createPlan).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "agency-yearly", priceCents: 90000, billingInterval: "year" })
    );
  });

  it("creates a free plan without a Stripe price", async () => {
    const result = await createPlanAction({ name: "Trial", slug: "trial", priceUsd: 0, yearlyPriceUsd: null, features: FEATURES, reason: "Free trial tier" });
    expect(result.success).toBe(true);
    expect(services.stripe.createStripeProductAndPrice).not.toHaveBeenCalled();
    expect(services.subscription.createPlan).toHaveBeenCalledWith(expect.objectContaining({ stripePriceId: null }));
  });

  it("rejects unknown feature keys", async () => {
    const result = await createPlanAction({
      name: "Agency",
      slug: "agency",
      priceUsd: 99,
      yearlyPriceUsd: null,
      features: { ...FEATURES, made_up: true } as any,
      reason: "New agency tier",
    });
    expect(result.success).toBe(false);
    expect(services.subscription.createPlan).not.toHaveBeenCalled();
  });

  it("saves both plans of a tier with the same name, order, visibility and features", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue(PRO_YEARLY);

    const result = await savePlanTierAction({ ...tierInput, name: "Pro+", sortOrder: 2 });
    expect(result.success).toBe(true);
    const shared = { name: "Pro+", sortOrder: 2, isActive: true, features: FEATURES };
    expect(services.subscription.updatePlan).toHaveBeenCalledWith(PLAN, shared);
    expect(services.subscription.updatePlan).toHaveBeenCalledWith("plan_yearly", shared);
    expect(services.stripe.replaceStripePrice).not.toHaveBeenCalled();
    expect(lastAudit()).toMatchObject({ action: "plan.save_tier", outcome: "succeeded" });
  });

  it("gives a changed price a new Stripe price, so subscribers keep the old one", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue(PRO_YEARLY);

    const result = await savePlanTierAction({ ...tierInput, priceUsd: 39, yearlyPriceUsd: 351 });
    expect(result.success).toBe(true);
    expect(services.stripe.replaceStripePrice).toHaveBeenCalledWith({
      oldStripePriceId: "price_pro",
      priceCents: 3900,
      currency: "USD",
      billingInterval: "month",
    });
    expect(services.stripe.replaceStripePrice).toHaveBeenCalledWith({
      oldStripePriceId: "price_pro_yr",
      priceCents: 35100,
      currency: "USD",
      billingInterval: "year",
    });
    expect(services.subscription.updatePlan).toHaveBeenCalledWith(PLAN, expect.objectContaining({ priceCents: 3900, stripePriceId: "price_new" }));
  });

  it("adds a yearly price to a monthly-only tier", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue(null);
    services.subscription.updatePlan.mockImplementation(async (id: string, changes: object) => ({ ...PRO, id, ...changes }));

    const result = await savePlanTierAction(tierInput);
    expect(result).toMatchObject({ success: true, yearlyOutcome: "added" });
    expect(services.subscription.createPlan).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "pro-yearly", priceCents: 26100, billingInterval: "year", features: FEATURES })
    );
  });

  it("stops selling yearly: the yearly plan is removed or archived", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue(PRO_YEARLY);
    services.subscription.deletePlan.mockResolvedValue({ action: "archived", message: "Archived." });

    const result = await savePlanTierAction({ ...tierInput, yearlyPriceUsd: null });
    expect(result).toMatchObject({ success: true, yearlyOutcome: "archived" });
    expect(services.stripe.archiveStripeProductAndPrice).toHaveBeenCalledWith("price_pro_yr");
    expect(services.subscription.deletePlan).toHaveBeenCalledWith("plan_yearly");
  });

  it("names the Stripe products after the tier, and reports when Stripe couldn't be updated", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue(PRO_YEARLY);
    services.subscription.updatePlan.mockImplementation(async (id: string, changes: object) => ({
      ...(id === PLAN ? PRO : PRO_YEARLY),
      ...changes,
    }));

    expect(await savePlanTierAction({ ...tierInput, name: "35mm" })).toMatchObject({ success: true, stripeNamesSynced: true });
    // Yearly first: a product both prices share ends up with the monthly name.
    expect(services.stripe.renameStripeProduct.mock.calls).toEqual([
      ["price_pro_yr", "35mm (yearly)"],
      ["price_pro", "35mm"],
    ]);

    services.stripe.renameStripeProduct.mockResolvedValue(false);
    expect(await savePlanTierAction({ ...tierInput, name: "35mm" })).toMatchObject({ success: true, stripeNamesSynced: false });
  });

  it("refuses bad prices before touching Stripe", async () => {
    services.subscription.getPlanById.mockResolvedValue(PRO);
    services.subscription.getPlanBySlug.mockResolvedValue(PRO_YEARLY);
    expect((await savePlanTierAction({ ...tierInput, yearlyPriceUsd: 348 })).error).toMatch(/twelve monthly payments/);
    expect((await savePlanTierAction({ ...tierInput, priceUsd: 0, yearlyPriceUsd: null })).error).toMatch(/can't become free/);

    services.subscription.getPlanById.mockResolvedValue({ ...PRO, slug: "starter", priceCents: 0, stripePriceId: null });
    expect((await savePlanTierAction({ ...tierInput, yearlyPriceUsd: null, priceUsd: 5 })).error).toMatch(/stays free/);

    services.subscription.getPlanById.mockResolvedValue(PRO_YEARLY);
    expect((await savePlanTierAction(tierInput)).error).toMatch(/monthly plan/);

    expect(services.stripe.replaceStripePrice).not.toHaveBeenCalled();
    expect(services.stripe.createStripeProductAndPrice).not.toHaveBeenCalled();
    expect(services.subscription.updatePlan).not.toHaveBeenCalled();
  });
});

describe("user controls", () => {
  it("signs another user out everywhere and records how many devices and logins ended", async () => {
    const result = await signOutUserEverywhereAction({ userId: OTHER_USER, reason: "Lost laptop" });
    expect(result).toMatchObject({ success: true, revokedDevices: 2, endedLogins: 3 });
    expect(userControls.signOutEverywhere).toHaveBeenCalledWith(OTHER_USER);
    expect(lastAudit()).toMatchObject({
      action: "user.sign_out_everywhere",
      targetLabel: "other@test",
      changes: { after: { revokedDevices: 2, endedLogins: 3 } },
    });
  });

  it("won't sign out, ban or reset the two-factor of the admin doing it", async () => {
    for (const result of [
      await signOutUserEverywhereAction({ userId: ADMIN, reason: "Testing it" }),
      await banUserAction({ userId: ADMIN, duration: "24h", reason: "Testing it" }),
      await resetUserTwoFactorAction({ userId: ADMIN, reason: "Testing it" }),
    ]) {
      expect(result.success).toBe(false);
    }
    expect(userControls.signOutEverywhere).not.toHaveBeenCalled();
    expect(userControls.ban).not.toHaveBeenCalled();
    expect(userControls.resetTwoFactor).not.toHaveBeenCalled();
  });

  it("bans for the chosen time, but not platform admins", async () => {
    const banned = await banUserAction({ userId: OTHER_USER, duration: "7d", reason: "Spam portfolio" });
    expect(banned.success).toBe(true);
    expect(userControls.ban).toHaveBeenCalledWith(OTHER_USER, "7d");
    expect(lastAudit()).toMatchObject({ action: "user.ban", changes: { after: { duration: "7d", bannedUntil: "2026-11-20T00:00:00Z" } } });

    readModel.getUser.mockResolvedValue({ id: OTHER_USER, email: "other@test", platformRole: "admin", bannedUntil: null });
    const admin = await banUserAction({ userId: OTHER_USER, duration: "7d", reason: "Spam portfolio" });
    expect(admin.success).toBe(false);
    expect(admin.error).toMatch(/platform admin role/);

    const badDuration = await banUserAction({ userId: OTHER_USER, duration: "forever", reason: "Spam portfolio" });
    expect(badDuration.success).toBe(false);
  });

  it("lifts a ban only when there is one", async () => {
    const notBanned = await unbanUserAction({ userId: OTHER_USER, reason: "Appeal accepted" });
    expect(notBanned.success).toBe(false);
    expect(userControls.unban).not.toHaveBeenCalled();

    readModel.getUser.mockResolvedValue({ id: OTHER_USER, email: "other@test", platformRole: "user", bannedUntil: "2999-01-01T00:00:00Z" });
    const lifted = await unbanUserAction({ userId: OTHER_USER, reason: "Appeal accepted" });
    expect(lifted.success).toBe(true);
    expect(userControls.unban).toHaveBeenCalledWith(OTHER_USER);
  });

  it("resets another user's two-factor sign-in", async () => {
    const result = await resetUserTwoFactorAction({ userId: OTHER_USER, reason: "Lost phone, identity checked" });
    expect(result).toMatchObject({ success: true, removedFactors: 1 });
    expect(lastAudit()).toMatchObject({ action: "user.reset_two_factor", changes: { before: { mfaEnabled: true } } });
  });
});

describe("searchAdminAction", () => {
  it("searches for platform admins, without writing an audit event", async () => {
    const result = await searchAdminAction("  studio  ");
    expect(result.success).toBe(true);
    expect(readModel.search).toHaveBeenCalledWith("studio");
    expect(result.results?.workspaces).toHaveLength(1);
    expect(record).not.toHaveBeenCalled();
  });

  it("doesn't query for fewer than 2 characters or for non-strings", async () => {
    expect(await searchAdminAction("s")).toEqual({ success: true, results: { workspaces: [], users: [], deliveries: [] } });
    expect(await searchAdminAction({ q: "studio" })).toMatchObject({ success: true });
    expect(readModel.search).not.toHaveBeenCalled();
  });

  it("is refused without the platform-admin check", async () => {
    vi.spyOn(adminContext, "getPlatformAdminServices").mockRejectedValue(new Error("Forbidden: Platform admin privileges required."));
    expect(await searchAdminAction("studio")).toEqual({ success: false, error: "Forbidden: Platform admin privileges required." });
  });
});

describe("suspension", () => {
  it("suspends only after the admin types the workspace's slug, and records it", async () => {
    const wrong = await suspendWorkspaceAction({ workspaceId: WS, confirmSlug: "studio-b", reason: "Stolen films reported" });
    expect(wrong.success).toBe(false);
    expect(wrong.error).toMatch(/studio-a/);
    expect(workspaceControls.suspend).not.toHaveBeenCalled();

    const done = await suspendWorkspaceAction({ workspaceId: WS, confirmSlug: "studio-a", reason: "Stolen films reported" });
    expect(done.success).toBe(true);
    expect(workspaceControls.suspend).toHaveBeenCalledWith(WS, "Stolen films reported", ADMIN);
    expect(lastAudit()).toMatchObject({ action: "workspace.suspend", targetLabel: "Studio A", reason: "Stolen films reported" });
  });

  it("lifts a suspension only when there is one", async () => {
    const notSuspended = await unsuspendWorkspaceAction({ workspaceId: WS, reason: "Report was wrong" });
    expect(notSuspended.success).toBe(false);

    readModel.getWorkspace.mockResolvedValue({ id: WS, brandName: "Studio A", slug: "studio-a", suspendedAt: "2026-11-13T12:00:00Z", suspendedReason: "Stolen films reported" });
    const lifted = await unsuspendWorkspaceAction({ workspaceId: WS, reason: "Report was wrong" });
    expect(lifted.success).toBe(true);
    expect(workspaceControls.unsuspend).toHaveBeenCalledWith(WS);
    expect(lastAudit()).toMatchObject({ action: "workspace.unsuspend", changes: { before: { suspendedReason: "Stolen films reported" } } });
  });
});

describe("the demo room setting", () => {
  it("takes the delivery from its review link, and audits what changed", async () => {
    const result = await updateDemoRoomAction({
      reviewLink: `https://cinespace.app/deliver/${DEMO_TOKEN}?ref=share`,
      reason: "Landing page demo",
    });
    expect(result).toMatchObject({ success: true, demoRoom: { deliveryId: DEMO_DELIVERY, showOnLanding: false } });
    expect(services.delivery.getDeliveryByShareToken).toHaveBeenCalledWith(DEMO_TOKEN, { allowExpired: true });
    expect(services.siteSettings.set).toHaveBeenCalledWith("demo_room", { deliveryId: DEMO_DELIVERY, showOnLanding: false }, ADMIN);
    expect(lastAudit()).toMatchObject({
      action: "site.update_demo_room",
      targetType: "site_setting",
      targetId: "demo_room",
      targetLabel: "Demo room: Aisha & Omar",
      outcome: "succeeded",
      changes: {
        before: { deliveryId: null, showOnLanding: false },
        after: { deliveryId: DEMO_DELIVERY, showOnLanding: false },
      },
    });
  });

  it("also takes the delivery from a short review link", async () => {
    services.shareLink = {
      findByShortCode: vi.fn(async (code: string) =>
        code === "Xk7pQ2mA9d" ? { link: { id: "l1" }, delivery: { id: DEMO_DELIVERY, title: "Aisha & Omar" } } : null
      ),
    };
    const result = await updateDemoRoomAction({ reviewLink: "https://cinespace.pro/r/Xk7pQ2mA9d", reason: "Landing page demo" });
    expect(result).toMatchObject({ success: true, demoRoom: { deliveryId: DEMO_DELIVERY } });
    expect(services.shareLink.findByShortCode).toHaveBeenCalledWith("Xk7pQ2mA9d");
    expect(services.delivery.getDeliveryByShareToken).not.toHaveBeenCalled();

    const unknown = await updateDemoRoomAction({ reviewLink: "https://cinespace.pro/r/Hn4tR8wZ2c", reason: "Landing page demo" });
    expect(unknown.error).toContain("No delivery has this review link");
  });

  it("refuses a link that isn't a review link, or that no delivery has, and saves nothing", async () => {
    const notALink = await updateDemoRoomAction({ reviewLink: "https://cinespace.app/p/studio", reason: "Landing page demo" });
    expect(notALink.error).toContain("review link");

    const unknown = await updateDemoRoomAction({ reviewLink: "/deliver/someone_elses_old_link", reason: "Landing page demo" });
    expect(unknown.error).toContain("No delivery has this review link");
    expect(lastAudit()).toMatchObject({ action: "site.update_demo_room", outcome: "failed" });
    expect(services.siteSettings.set).not.toHaveBeenCalled();
  });

  it("puts it on the landing page only once a delivery is chosen", async () => {
    const tooSoon = await updateDemoRoomAction({ showOnLanding: true, reason: "Launch the demo" });
    expect(tooSoon.error).toBe("Choose the demo delivery first.");
    expect(services.siteSettings.set).not.toHaveBeenCalled();

    services.siteSettings.get.mockResolvedValue({ deliveryId: DEMO_DELIVERY, showOnLanding: false });
    const shown = await updateDemoRoomAction({ showOnLanding: true, reason: "Launch the demo" });
    expect(shown.success).toBe(true);
    expect(services.siteSettings.set).toHaveBeenCalledWith("demo_room", { deliveryId: DEMO_DELIVERY, showOnLanding: true }, ADMIN);
  });

  it("removing the demo room also takes it off the landing page", async () => {
    services.siteSettings.get.mockResolvedValue({ deliveryId: DEMO_DELIVERY, showOnLanding: true });
    const result = await updateDemoRoomAction({ reviewLink: "", reason: "Recording a new demo" });
    expect(result.success).toBe(true);
    expect(services.siteSettings.set).toHaveBeenCalledWith("demo_room", { deliveryId: null, showOnLanding: false }, ADMIN);
  });

  it("needs something to change", async () => {
    const result = await updateDemoRoomAction({ reason: "Nothing really" });
    expect(result.error).toBe("Change at least one thing.");
    expect(services.siteSettings.set).not.toHaveBeenCalled();
  });
});

describe("createClientAccountAction", () => {
  const input = {
    fullName: "Karim Benali",
    email: " Karim@Studio.test ",
    studioName: "Benali Films",
    sendEmail: true,
    reason: "Met at the Dubai film market, wants to try deliveries",
  };

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = "https://cinespace.test";
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = appUrl;
  });

  it("creates the account, names its workspace after the studio and emails the setup link", async () => {
    const result = await createClientAccountAction(input);

    expect(result.success).toBe(true);
    expect(userControls.createClientAccount).toHaveBeenCalledWith({ email: "karim@studio.test", fullName: "Karim Benali" });
    expect(services.workspace.renameNewWorkspace).toHaveBeenCalledWith(NEW_WS, "Benali Films");
    expect(services.notification.sendAccountSetupEmail).toHaveBeenCalledWith({
      workspaceId: NEW_WS,
      recipientEmail: "karim@studio.test",
      fullName: "Karim Benali",
      setupLink: `https://cinespace.test/welcome/${SETUP_TOKEN}`,
      linkDays: 7,
    });
    expect(result).toMatchObject({
      userId: NEW_USER,
      email: "karim@studio.test",
      workspace: { id: NEW_WS, name: "Benali Films", slug: "benali-films" },
      setupLink: `https://cinespace.test/welcome/${SETUP_TOKEN}`,
      emailSent: true,
      emailError: null,
      workspaceWarning: null,
    });
  });

  it("audits the new user by id, without the link", async () => {
    await createClientAccountAction(input);
    const audit = lastAudit();
    expect(audit).toMatchObject({
      action: "user.create",
      targetType: "user",
      targetId: NEW_USER,
      targetLabel: "karim@studio.test",
      outcome: "succeeded",
      reason: "Met at the Dubai film market, wants to try deliveries",
      changes: { after: { email: "karim@studio.test", workspaceId: NEW_WS, setupEmail: "sent", setupLinkExpiresAt: SETUP_EXPIRES } },
    });
    expect(JSON.stringify(audit)).not.toContain(SETUP_TOKEN.split(".")[1]);
  });

  it("keeps the trigger's workspace name when no studio name is given", async () => {
    const result = await createClientAccountAction({ ...input, studioName: "" });
    expect(services.workspace.renameNewWorkspace).not.toHaveBeenCalled();
    expect(result).toMatchObject({ workspace: { name: "Karim Benali", slug: "karim-benali" } });
  });

  it("only shows the link when the admin sends it themselves", async () => {
    const result = await createClientAccountAction({ ...input, sendEmail: false });
    expect(services.notification.sendAccountSetupEmail).not.toHaveBeenCalled();
    expect(result).toMatchObject({ emailSent: false, emailError: null });
    expect(lastAudit().changes.after.setupEmail).toBe("not requested");
  });

  it("still succeeds when the email or the rename fails: the account exists, and the link can be copied", async () => {
    services.notification.sendAccountSetupEmail.mockResolvedValue({ success: false, error: "Provider rejected the sender" });
    services.workspace.renameNewWorkspace.mockRejectedValue(new Error("slug taken"));
    const result = await createClientAccountAction(input);
    expect(result).toMatchObject({
      success: true,
      emailSent: false,
      emailError: "Provider rejected the sender",
      workspace: { name: "Karim Benali" },
    });
    expect(result.success && result.workspaceWarning).toMatch(/Karim Benali/);
    expect(lastAudit().changes.after.setupEmail).toBe("failed");
  });

  it("refuses an address that already has an account, and audits the attempt", async () => {
    userControls.createClientAccount.mockRejectedValue(new Error("An account with this email already exists."));
    const result = await createClientAccountAction(input);
    expect(result).toEqual({ success: false, error: "An account with this email already exists." });
    expect(services.notification.sendAccountSetupEmail).not.toHaveBeenCalled();
    expect(lastAudit()).toMatchObject({ action: "user.create", outcome: "failed", targetId: null });
  });

  it("checks the email address", async () => {
    const result = await createClientAccountAction({ ...input, email: "not-an-email" });
    expect(result.success).toBe(false);
    expect(userControls.createClientAccount).not.toHaveBeenCalled();
  });
});

describe("sendSetupLinkAction", () => {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = appUrl;
  });
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = "https://cinespace.test";
    readModel.getUser.mockResolvedValue({
      id: NEW_USER,
      email: "karim@studio.test",
      fullName: "Karim Benali",
      platformRole: "user",
      bannedUntil: null,
      lastSignInAt: null,
      primaryWorkspace: { id: NEW_WS, name: "Benali Films", slug: "benali-films" },
    });
  });

  it("replaces the link of an account nobody has signed in to, and emails it", async () => {
    const result = await sendSetupLinkAction({ userId: NEW_USER, sendEmail: true, reason: "The first link expired" });
    expect(result).toMatchObject({ success: true, setupLink: `https://cinespace.test/welcome/${SETUP_TOKEN}`, emailSent: true });
    expect(userControls.issueSetupLink).toHaveBeenCalledWith(NEW_USER);
    expect(services.notification.sendAccountSetupEmail).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: NEW_WS, recipientEmail: "karim@studio.test" })
    );
    expect(lastAudit()).toMatchObject({ action: "user.send_setup_link", targetId: NEW_USER, outcome: "succeeded" });
  });

  it("refuses once they've signed in: they reset their password instead", async () => {
    readModel.getUser.mockResolvedValue({ id: NEW_USER, email: "karim@studio.test", lastSignInAt: "2026-11-16T09:00:00Z" });
    const result = await sendSetupLinkAction({ userId: NEW_USER, sendEmail: true, reason: "They lost the email" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/signed in before/);
    expect(userControls.issueSetupLink).not.toHaveBeenCalled();
  });

  it("refuses for a banned account", async () => {
    readModel.getUser.mockResolvedValue({
      id: NEW_USER,
      email: "karim@studio.test",
      lastSignInAt: null,
      bannedUntil: "2099-01-01T00:00:00Z",
    });
    const result = await sendSetupLinkAction({ userId: NEW_USER, sendEmail: true, reason: "They asked again" });
    expect(result).toEqual({ success: false, error: "Lift their ban before sending a setup link." });
  });
});

