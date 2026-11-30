import { beforeEach, describe, expect, it, vi } from "vitest";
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
  const from = () => ({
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
