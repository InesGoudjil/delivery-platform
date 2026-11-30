import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/lib/env";
import { BillingLifecycleService } from "@/core/services/billing-lifecycle.service";
import { LIBRARY_EMAILS } from "@/core/notifications/email-library";
import { renderLibraryEmail } from "@/core/notifications/render-email";

const DAY = 86_400_000;
const NOW = new Date("2027-01-10T08:00:00Z");
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();
const plans = [
  { id: "free", slug: "starter", name: "Super 8", priceCents: 0, currency: "USD", billingInterval: "month", features: {} },
  { id: "pro", slug: "pro", name: "35mm", priceCents: 3500, currency: "USD", billingInterval: "month", features: { storage_gb: 1024 } },
  { id: "studio", slug: "studio", name: "70mm", priceCents: 7200, currency: "USD", billingInterval: "month", features: { storage_gb: 3072 } },
  { id: "pro-y", slug: "pro-yearly", name: "35mm", priceCents: 34900, currency: "USD", billingInterval: "year", features: {} },
] as any[];

let subs: any[];
let claims: Set<string>;
let sent: any[];
let sendFromPedro: any;
let rpc: any;
let insertError: any;
let details: any;
let addons: { data: any; error: any };
let service: BillingLifecycleService;

beforeEach(() => {
  subs = [];
  claims = new Set();
  sent = [];
  insertError = null;
  details = { amountCents: 3500, currency: "USD", nextAttempt: at(2), renewalCents: 34900, cardLast4: "4242", cancelAt: null };
  rpc = vi.fn().mockResolvedValue({ data: [], error: null });
  sendFromPedro = vi.fn(async (email: any) => {
    // Every email must render: a missing value would throw at send time.
    renderLibraryEmail(email.emailId, email.values, { kind: "cinespace" });
    sent.push(email);
    return { success: true };
  });
  addons = { data: [], error: null };
  const from = () => ({
    select: () => {
      const query: any = { eq: () => query, in: () => query, or: async () => addons };
      return query;
    },
    insert: async (row: any) => {
      if (insertError) return { error: insertError };
      const key = [row.workspace_id, row.kind, row.key].join("|");
      if (claims.has(key)) return { error: { code: "23505" } };
      claims.add(key);
      return { error: null };
    },
    delete: () => {
      const parts: string[] = [];
      const query: any = {
        eq: (_column: string, value: string) => {
          parts.push(value);
          if (parts.length === 3) claims.delete(parts.join("|"));
          return query;
        },
        then: (resolve: any) => resolve({ error: null }),
      };
      return query;
    },
  });
  service = new BillingLifecycleService({
    supabase: { from, rpc } as any,
    subscriptions: { listAllSubscriptions: async () => subs } as any,
    plans: { listAllPlans: async () => plans, findById: async (id: string) => plans.find((p) => p.id === id) ?? null } as any,
    workspaces: { findById: async () => ({ slug: "acme", brandName: "Acme" }) } as any,
    members: { listNotificationRecipients: vi.fn(async () => [{ userId: "o", email: "owner@test", firstName: "Sara" }]) },
    notifications: { sendFromPedro },
    stripe: { getBillingDetails: vi.fn(async () => details) },
  });
});

const run = (days = 0) => service.run("https://app.test", new Date(NOW.getTime() + days * DAY));
const failing = (extra: any = {}) => ({
  workspaceId: "w", planId: "pro", status: "past_due", paymentProviderSubId: "sub_1", graceEndsAt: at(7), ...extra,
});
const kinds = () => sent.map((s) => s.emailId);

describe("a failed payment", () => {
  it("sends 21 at once, 22 three days before the end, 24 at the end: each once", async () => {
    subs = [failing()];
    for (const day of [0, 0.1, 1, 3.9, 4.1, 5, 6.9, 7.1, 8, 20]) {
      if (day > 5) subs = [failing({ status: "canceled" })]; // Stripe gave up before day 7
      await run(day);
    }
    expect(kinds()).toEqual(["payment-failed", "payment-failed-final", "plan-cancelled"]);
    expect(sent[0].values).toMatchObject({ first_name: "Sara", amount: "$35", billing_link: "https://app.test/acme/subscription" });
    expect(sent[0].values.retry_date).toContain("2027");
  });

  it("still goes out when Stripe can't be asked", async () => {
    details = null;
    subs = [failing()];
    await run();
    expect(sent[0].values).toMatchObject({ amount: "$35", retry_date: "", no_retry: "yes" });
  });

  it("stops once the payment went through", async () => {
    subs = [failing({ status: "active", graceEndsAt: null })];
    await run(4.5);
    expect(sent).toEqual([]);
  });

  it("writes nothing about failures from long ago, or workspaces that never paid", async () => {
    subs = [failing({ graceEndsAt: at(-30) }), failing({ workspaceId: "w2", paymentProviderSubId: null })];
    await run();
    expect(sent).toEqual([]);
  });

  it("is sent again only when the first send failed", async () => {
    subs = [failing()];
    sendFromPedro.mockResolvedValueOnce({ success: false });
    await run();
    expect(sent).toEqual([]);
    await run(0.01);
    await run(0.02);
    expect(kinds()).toEqual(["payment-failed"]);
  });

  it("one workspace's failure doesn't hold back the others", async () => {
    subs = [failing(), failing({ workspaceId: "w2", paymentProviderSubId: "sub_2" })];
    sendFromPedro.mockRejectedValueOnce(new Error("smtp"));
    expect(await run()).toMatchObject({ sent: 1, failed: 1 });
  });

  it("sends nothing while the table isn't there: nothing would stop repeats", async () => {
    subs = [failing()];
    insertError = { code: "PGRST205" };
    expect(await run()).toMatchObject({ sent: 0, failed: 0 });
  });
});

describe("a yearly renewal", () => {
  const yearly = { workspaceId: "w", planId: "pro-y", status: "active", paymentProviderSubId: "sub_y", currentPeriodEnd: at(10) };
  it("is announced once, 7 days before", async () => {
    subs = [yearly];
    for (const day of [0, 2, 3.5, 5, 11]) await run(day);
    expect(kinds()).toEqual(["yearly-renewal"]);
    expect(sent[0].values).toMatchObject({ amount: "$349", card_last4: "4242" });
  });
  it("isn't when it was cancelled, or is monthly", async () => {
    subs = [yearly, { ...yearly, workspaceId: "w2", planId: "pro", paymentProviderSubId: "sub_m" }];
    details = { ...details, cancelAt: at(10) };
    await run(5);
    expect(sent).toEqual([]);
  });
});

describe("subscription events", () => {
  const event = (extra: any = {}) => ({
    applied: true, workspaceId: "w", plan: plans[2], subscriptionId: "sub_1", previousPlanId: "studio", cancelAt: null, ...extra,
  });
  const after = (result: any, key = "evt_1", origin: string | null = "https://app.test") =>
    service.afterSubscriptionEvent(result, origin, key);

  it("sends 23 for a change between paid plans, once per event", async () => {
    await after(event({ previousPlanId: "pro" }));
    await after(event({ previousPlanId: "pro" }));
    expect(kinds()).toEqual(["plan-changed"]);
    expect(sent[0].values).toMatchObject({ old_plan_name: "35mm", new_plan_name: "70mm", price: "$72", plan_storage: "3 TB" });
  });

  it("sends no 23 for a first purchase, a renewal or an unapplied event", async () => {
    await after(event({ previousPlanId: "free" }));
    await after(event());
    await after(event({ previousPlanId: "pro", applied: false }));
    await after(event({ previousPlanId: "pro" }), "evt_2", null);
    expect(sent).toEqual([]);
  });

  it("sends 24 when the customer cancels, once per cancellation date", async () => {
    await after(event({ cancelAt: at(20) }), "evt_1");
    await after(event({ cancelAt: at(20) }), "evt_2");
    expect(kinds()).toEqual(["plan-cancelled"]);
  });

  it("never throws: the webhook must answer Stripe", async () => {
    sendFromPedro.mockRejectedValue(new Error("smtp"));
    await expect(after(event({ cancelAt: at(20) }))).resolves.toBeUndefined();
  });
});

describe("seats", () => {
  it("tells the owners about a new overage, with the deadline", async () => {
    rpc.mockResolvedValue({
      data: [
        { workspace_id: "w", change: "over", seats: 1, members: 5, since: NOW.toISOString() },
        { workspace_id: "w2", change: "limited", seats: 1, members: 5, since: at(-14) },
      ],
      error: null,
    });
    expect(await run()).toMatchObject({ seats: 2, sent: 1 });
    expect(sent[0]).toMatchObject({ emailId: "seats-over", values: { members_link: "https://app.test/acme/members" } });
    expect(sent[0].values.deadline).toBe("24 January 2027");
  });

  it("does nothing before the migration", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    expect(await run()).toMatchObject({ seats: 0 });
  });
});

it("keeps the library's numbers", () => {
  expect(
    (["yearly-renewal", "payment-failed", "payment-failed-final", "plan-changed", "plan-cancelled"] as const).map(
      (id) => LIBRARY_EMAILS[id].number
    )
  ).toEqual([20, 21, 22, 23, 24]);
});

describe("Silo storage that ended", () => {
  const lapsed = (used = 5e12) => {
    rpc.mockImplementation(async (name: string) => ({
      data: name === "silo_overview" ? [{ workspace_id: "w", lapsed_at: at(0), used_bytes: used }] : [],
      error: null,
    }));
  };

  it("tells the owner at once, 30 and 7 days before it locks, and when it does: each once", async () => {
    lapsed();
    for (const day of [0, 1, 59, 61, 70, 84, 89, 90.1, 93, 100, 200]) await run(day);
    expect(kinds()).toEqual(["silo-ended", "silo-ended", "silo-ended", "silo-locked"]);
    expect(sent[0].values).toMatchObject({ silo_size: "4.5 TB", silo_link: "https://app.test/acme/storage/silo" });
  });

  it("says nothing when nothing is archived, or before the migration", async () => {
    lapsed(0);
    await run(1);
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    await run(1);
    expect(sent).toEqual([]);
  });
});

describe("the paid Silo add-on", () => {
  const addon = (extra: any = {}) => ({
    stripe_subscription_id: "sub_silo", workspace_id: "w", silo_tb: 3, status: "active",
    current_period_end: at(7), cancel_at: null, past_due_at: null, ...extra,
  });
  beforeEach(() => {
    details = { ...details, renewalCents: 8900 };
  });

  it("reminds the owner once, a week before it renews, with the whole price", async () => {
    addons.data = [addon()];
    for (const day of [-1, 0, 1, 6, 8]) await run(day);
    expect(kinds()).toEqual(["silo-renewal"]);
    expect(sent[0].values).toMatchObject({ silo_tb: 3, amount: "$267", silo_link: "https://app.test/acme/storage/silo" });
  });

  it("doesn't remind when Stripe says it won't renew, or nothing is bought", async () => {
    addons.data = [addon({ silo_tb: 0 })];
    await run();
    addons.data = [addon()];
    details.cancelAt = at(7);
    await run();
    expect(sent).toEqual([]);
  });

  it("tells a failed payment once per failure", async () => {
    addons.data = [addon({ status: "past_due", past_due_at: at(0) })];
    await run();
    await run(1);
    addons.data = [addon({ status: "past_due", past_due_at: at(400) })];
    await run(400);
    expect(kinds()).toEqual(["silo-payment-failed", "silo-payment-failed"]);
  });

  it("confirms a cancellation once, with the day it locks", async () => {
    addons.data = [addon({ cancel_at: "2027-06-01T00:00:00Z" })];
    for (const day of [0, 1, 3, 300]) await run(day);
    expect(kinds()).toEqual(["silo-cancelled"]);
    expect(sent[0].values).toMatchObject({ end_date: "1 June 2027", lock_date: "30 August 2027" });
  });

  it.each(["42P01", "42703", "PGRST205", "57014"])("holds nothing else back when the table can't be read (%s)", async (code) => {
    addons = { data: null, error: { code, message: "x" } };
    subs = [failing()];
    await run();
    expect(kinds()).toEqual(["payment-failed"]);
  });
});

describe("what we are told about The Silo", () => {
  const saved = { isSiloEnabled: env.isSiloEnabled, EMAIL_REPLY_TO: env.EMAIL_REPLY_TO };
  let beats: Record<string, any>;
  const heartbeat: any = {
    get: async (name: string) => beats[name] ?? null,
    finished: async (name: string) => void (beats[name] = { lastFinishedAt: now.toISOString() }),
  };
  let now: Date;
  const watch = (minutes: number) => service.watchSiloWorker(heartbeat, (now = new Date(NOW.getTime() + minutes * 60_000)));
  beforeEach(() => {
    Object.assign(env, { isSiloEnabled: true, EMAIL_REPLY_TO: "us@test" });
    beats = { silo: { lastFinishedAt: NOW.toISOString() } };
  });
  afterEach(() => void Object.assign(env, saved));

  it("says once a day that the worker has stopped", async () => {
    for (const minutes of [1, 29, 31, 60, 1400, 31 + 1441]) await watch(minutes);
    expect(sent.map((s) => s.to)).toEqual(["us@test", "us@test"]);
  });

  it("says it when it never ran, not while The Silo is off, and again when the email failed", async () => {
    beats = {};
    env.isSiloEnabled = false;
    expect(await watch(0)).toBe(false);
    env.isSiloEnabled = true;
    sendFromPedro.mockResolvedValueOnce({ success: false });
    expect(await watch(0)).toBe(false);
    expect(await watch(1)).toBe(true);
    expect(await watch(2)).toBe(false);
  });

  it("lists what differs from AWS", async () => {
    const sample = [{ archive_key: "silo/a", problem: "missing", detail: "5 bytes", found_at: at(0) }];
    expect(await service.siloCheckAlert({ open: 1, untold: 1, sample } as any)).toBe(true);
    expect(sent[0].values.details).toBe("missing: silo/a (5 bytes)");
    env.EMAIL_REPLY_TO = "";
    expect(await service.siloCheckAlert({ open: 1, untold: 1, sample } as any)).toBe(false);
  });
});
