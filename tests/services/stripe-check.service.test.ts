import { describe, expect, it, vi } from "vitest";
import { StripeCheckService, compareWithStripe } from "@/core/services/stripe-check.service";

const plans = [
  { id: "pro", name: "35mm", stripePriceId: "price_pro" },
  { id: "studio", name: "70mm", stripePriceId: "price_studio" },
] as any[];
const ws = (id: string, extra: any = {}) => ({ id, deletedAt: null, ...extra }) as any;
const live = (id: string, workspaceId: string | undefined, extra: any = {}) =>
  ({ id, status: "active", customer: `cus_${id}`, metadata: { workspace_id: workspaceId }, items: { data: [{ price: { id: "price_pro" } }] }, ...extra }) as any;
const row = (workspaceId: string, sub: string | null, extra: any = {}) =>
  ({ workspaceId, planId: "pro", status: "active", paymentProviderSubId: sub, ...extra }) as any;
const check = (l: any[], o: any[], w = [ws("w1")]) => compareWithStripe(l, o, plans, w).map((i) => i.problem);

describe("compareWithStripe", () => {
  it("is quiet when everything agrees, free workspaces and add-ons included", () => {
    expect(
      check(
        [live("sub_1", "w1"), live("sub_add", "w1", { customer: "cus_sub_1", metadata: { workspace_id: "w1", type: "storage_addon" } })],
        [row("w1", "sub_1"), row("w2", null)],
        [ws("w1"), ws("w2")]
      )
    ).toEqual([]);
  });

  it.each([
    ["an unknown workspace", [live("sub_1", "gone")], [], [ws("w1")], /no workspace/],
    ["a deleted workspace", [live("sub_1", "w1")], [row("w1", "sub_1")], [ws("w1", { deletedAt: "2027" })], /deleted workspace/],
    ["a subscription we don't follow", [live("sub_2", "w1")], [row("w1", "sub_old", { status: "canceled" })], [ws("w1")], /don't follow/],
    ["a plan Stripe stopped billing", [], [row("w1", "sub_1")], [ws("w1")], /no longer bills/],
    ["a different status", [live("sub_1", "w1", { status: "past_due" })], [row("w1", "sub_1")], [ws("w1")], /Stripe has "past_due"/],
    ["a different plan", [live("sub_1", "w1", { items: { data: [{ price: { id: "price_studio" } }] } })], [row("w1", "sub_1")], [ws("w1")], /Stripe bills 70mm/],
  ])("reports %s", (_label, l, o, w, problem) => {
    const found = check(l as any, o as any, w as any);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(problem);
  });

  it("reports someone paying for two plans", () => {
    const found = check([live("sub_1", "w1", { customer: "c" }), live("sub_2", "w1", { customer: "c" })], [row("w1", "sub_1")]);
    expect(found.some((p) => /pays for 2 plans/.test(p))).toBe(true);
  });

  it("takes unpaid as our canceled", () => {
    expect(check([live("sub_1", "w1", { status: "unpaid" })], [row("w1", "sub_1", { status: "canceled" })])).toEqual([]);
  });
});

describe("the nightly run", () => {
  const build = (lastStartedAt: string | null, listLive = vi.fn(async () => [live("sub_x", "gone")])) => {
    const heartbeats = { get: vi.fn(async () => (lastStartedAt ? { lastStartedAt } : null)), started: vi.fn(), finished: vi.fn() } as any;
    const repo = (method: string, value: unknown) => ({ [method]: async () => value }) as any;
    const service = new StripeCheckService(
      { listLiveSubscriptions: listLive } as any,
      repo("listAllSubscriptions", []), repo("listAllPlans", plans), repo("listAllWorkspaces", [ws("w1")]), heartbeats
    );
    return { service, heartbeats, listLive };
  };
  const now = new Date("2027-01-10T10:00:00Z");

  it("stores what it found, and changes nothing else", async () => {
    const { service, heartbeats } = build(null);
    expect(await service.runIfDue(now)).toEqual({ issues: 1 });
    expect(heartbeats.finished).toHaveBeenCalledWith("stripe-check", "ok", expect.objectContaining({ total: 1 }));
  });

  it("runs once a day", async () => {
    const { service, listLive } = build("2027-01-10T01:00:00Z");
    expect(await service.runIfDue(now)).toBeNull();
    expect(listLive).not.toHaveBeenCalled();
    expect(await build("2027-01-09T10:00:00Z").service.runIfDue(now)).not.toBeNull();
  });

  it("records a failure", async () => {
    const { service, heartbeats } = build(null, vi.fn().mockRejectedValue(new Error("stripe down")));
    await expect(service.runIfDue(now)).rejects.toThrow();
    expect(heartbeats.finished).toHaveBeenCalledWith("stripe-check", "failed", null, expect.any(String));
  });
});
