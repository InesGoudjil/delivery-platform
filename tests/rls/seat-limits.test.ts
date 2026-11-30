import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./supabase-test-db";

/** 20261207120000_billing_lifecycle.sql: members over the plan's seats become read-only. */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { owner: id("0", 1), m1: id("0", 2), m2: id("0", 3), m3: id("0", 4) };
const W = id("1", 1);
const PLAN = { free: id("7", 1), three: id("7", 2), five: id("7", 3) };

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.owner(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${U.owner}', 'o'), ('${U.m1}', '1'), ('${U.m2}', '2'), ('${U.m3}', '3');
    insert into public.plans (id, name, slug, features) values
      ('${PLAN.free}', 'S', 'starter', '{"team_seats": 1, "client_links": -1}'),
      ('${PLAN.three}', '3', 'three', '{"team_seats": 3, "client_links": -1}'),
      ('${PLAN.five}', '5', 'studio', '{"team_seats": 5, "client_links": -1}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W}', '${U.owner}', 'A', 'a');
    insert into public.workspace_members (workspace_id, user_id, role, joined_at) values
      ('${W}', '${U.owner}', 'owner', now()), ('${W}', '${U.m1}', 'admin', now() - interval '9 days'),
      ('${W}', '${U.m2}', 'editor', now() - interval '8 days'), ('${W}', '${U.m3}', 'editor', now() - interval '7 days');
    insert into public.subscriptions (workspace_id, plan_id, status) values ('${W}', '${PLAN.five}', 'active');
    insert into public.deliveries (workspace_id, title, share_token) values ('${W}', 'r', 't');
    set session_replication_role = origin;
  `);
}, 120_000);
afterAll(() => db?.close());

beforeEach(() =>
  db.owner(`
    update public.workspace_members set read_only_at = null;
    delete from public.workspace_seat_overages; delete from public.workspace_invitations;
    update public.subscriptions set plan_id = '${PLAN.five}'`)
);

const plan = (p: string) => db.owner(`update public.subscriptions set plan_id = '${p}'`);
const apply = async (days = 0) =>
  (await db.owner(`select change, seats, members from public.apply_seat_limits(now() + interval '${days} days')`)) as any[];
const readOnly = async () =>
  (await db.owner(`select user_id from public.workspace_members where read_only_at is not null order by joined_at`)).map((r) => r.user_id);
const as = (user: string, sql: string) => db.as("authenticated", user, sql);

describe("seats after a downgrade", () => {
  it("leave everyone alone while there are enough", async () => {
    expect(await apply()).toEqual([]);
    expect(await apply(60)).toEqual([]);
  });

  it("announce the overage once and revoke pending invitations, then wait 14 days", async () => {
    await db.owner(`insert into public.workspace_invitations (workspace_id, inviter_id, email, role) values ('${W}', '${U.owner}', 'p@t', 'editor')`);
    await plan(PLAN.three);
    expect(await apply()).toEqual([{ change: "over", seats: 3, members: 4 }]);
    expect(await apply(1)).toEqual([]);
    expect(await apply(13.9)).toEqual([]);
    expect(await readOnly()).toEqual([]);
    expect(await db.owner(`select status from public.workspace_invitations`)).toEqual([{ status: "revoked" }]);
  });

  it("make the newest members read-only, never the owner, and only once", async () => {
    await plan(PLAN.three);
    await apply();
    expect(await apply(14.1)).toEqual([{ change: "limited", seats: 3, members: 4 }]);
    expect(await readOnly()).toEqual([U.m3]);
    expect(await apply(15)).toEqual([]);

    await plan(PLAN.free);
    await apply(16);
    expect(await readOnly()).toEqual([U.m1, U.m2, U.m3]);
    expect((await as(U.owner, `update public.workspaces set brand_name = 'B'`)).affected).toBe(1);
  });

  it("read-only means viewer: they look, they don't change", async () => {
    await plan(PLAN.free);
    await apply();
    await apply(15);
    for (const user of [U.m1, U.m3]) {
      expect((await as(user, "select 1 from public.deliveries")).rows).toHaveLength(1);
      expect((await as(user, "update public.deliveries set title = 'x'")).affected).toBe(0);
    }
    expect((await as(U.m1, `update public.workspaces set brand_name = 'x'`)).affected).toBe(0);
    expect((await as(U.m1, `update public.workspace_members set read_only_at = null where user_id = '${U.m1}'`)).affected).toBe(0);
  });

  it("can't be lifted by a member, not even the owner", async () => {
    await plan(PLAN.free);
    await apply();
    await apply(15);
    const outcome = await as(U.owner, `update public.workspace_members set read_only_at = null where user_id = '${U.m1}'`);
    expect(outcome.code).toBe("42501");
  });

  it("come back with an upgrade, or when the owner removes someone", async () => {
    await plan(PLAN.three);
    await apply();
    await apply(15);
    expect(await readOnly()).toEqual([U.m3]);
    await plan(PLAN.five);
    expect(await apply(16)).toEqual([{ change: "restored", seats: 5, members: 4 }]);
    expect(await readOnly()).toEqual([]);

    await plan(PLAN.three);
    await apply(17);
    await apply(32);
    await db.owner(`begin; delete from public.workspace_members where user_id = '${U.m1}'`);
    try {
      expect(await apply(33)).toEqual([{ change: "restored", seats: 3, members: 3 }]);
      expect(await readOnly()).toEqual([]);
    } finally {
      await db.owner("rollback");
    }
  });

  it("start a new 14 days after a recovery", async () => {
    await plan(PLAN.three);
    await apply();
    await plan(PLAN.five);
    await apply(1);
    await plan(PLAN.three);
    expect(await apply(20)).toEqual([{ change: "over", seats: 3, members: 4 }]);
    expect(await apply(30)).toEqual([]);
  });

  it("is run by the server only", async () => {
    expect((await as(U.owner, "select * from public.apply_seat_limits()")).error).toMatch(/permission denied/);
  });
});
