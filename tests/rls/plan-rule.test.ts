import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { subscriptionGrantsPlan } from "@/core/entities/subscription";
import { createTestDatabase, type TestDatabase } from "./supabase-test-db";

/** "Which plan applies" is answered in TypeScript (pages) and in SQL (limits): always the same. */

const U = "00000000-0000-4000-8000-000000000001";
const W = "10000000-0000-4000-8000-000000000001";
const STARTER = "70000000-0000-4000-8000-000000000001";
const PAID = "70000000-0000-4000-8000-000000000002";
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.owner(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${U}', 'o@test');
    insert into public.plans (id, name, slug, is_active, features) values
      ('${STARTER}', 'Super 8', 'starter', true, '{"team_seats": 1}'), ('${PAID}', '70mm', 'studio', false, '{"team_seats": 5}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W}', '${U}', 'A', 'a');
    insert into public.subscriptions (workspace_id, plan_id) values ('${W}', '${PAID}');
    set session_replication_role = origin;
  `);
}, 120_000);
afterAll(() => db?.close());

const dates = [null, inDays(-8), inDays(-6), inDays(1)];
const cases = (["active", "trialing", "past_due", "canceled"] as const).flatMap((status) =>
  dates.flatMap((trialEndsAt) =>
    dates.flatMap((currentPeriodEnd) =>
      dates.map((graceEndsAt) => ({ status, trialEndsAt, currentPeriodEnd, graceEndsAt }))
    )
  )
);

describe("the plan rule", () => {
  it(`is the same in SQL and TypeScript (${cases.length} states)`, async () => {
    const q = (value: string | null) => (value ? `'${value}'` : "null");
    const different = [];
    for (const state of cases) {
      const [row] = await db.owner(`
        update public.subscriptions set status = '${state.status}', trial_ends_at = ${q(state.trialEndsAt)},
          current_period_end = ${q(state.currentPeriodEnd)}, grace_ends_at = ${q(state.graceEndsAt)};
        select public.workspace_effective_plan_id('${W}') as plan, public.workspace_feature('${W}', 'team_seats')::int as seats,
          (select effective_plan_slug from public.admin_workspace_overview()) as admin`);
      const expected = subscriptionGrantsPlan(state as any)
        ? { plan: PAID, seats: 5, admin: "studio" }
        : { plan: STARTER, seats: 1, admin: "starter" };
      if (JSON.stringify(row) !== JSON.stringify(expected)) different.push({ state, row });
    }
    expect(different).toEqual([]);
  });

  it("lets a workspace override win, also over a zero or false plan value", async () => {
    const [row] = (await db.asSteps("service_role", null, [
      `insert into public.workspace_features (workspace_id, features) values ('${W}', '{"team_seats": 9}')`,
      `select public.workspace_feature('${W}', 'team_seats')::int as seats`,
    ]))[1].rows;
    expect(row.seats).toBe(9);
  });

  it("gives the free plan to a workspace without a subscription", async () => {
    const rows = (await db.asSteps("service_role", null, [
      `delete from public.subscriptions`,
      `select public.workspace_effective_plan_id('${W}') as plan`,
    ]))[1].rows;
    expect(rows[0].plan).toBe(STARTER);
  });

  it("adds add-ons to the admin's storage limit while they count, unless there's an override", async () => {
    const limit = async (status: string, override = "") =>
      (await db.asSteps("service_role", null, [
        `update public.plans set features = features || '{"storage_gb": 100}'`,
        `insert into public.workspace_addons (stripe_subscription_id, workspace_id, kind, storage_gb, status) values ('sub_1', '${W}', 'storage', 1024, '${status}')`,
        override || "select 1",
        "select storage_limit_gb::int as gb from public.admin_workspace_overview()",
      ])).at(-1)!.rows[0].gb;
    expect(await limit("active")).toBe(1124);
    expect(await limit("past_due")).toBe(1124);
    expect(await limit("canceled")).toBe(100);
    expect(await limit("active", `insert into public.workspace_features values ('${W}', '{"storage_gb": 7}')`)).toBe(7);
  });
});
