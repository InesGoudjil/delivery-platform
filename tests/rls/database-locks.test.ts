import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type ApiRole, type TestDatabase } from "./supabase-test-db";

/** 20261204120000_database_locks.sql: what plans sell is enforced where it's written. */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { owner: id("0", 1), admin: id("0", 2), x: id("0", 3), y: id("0", 4) };
const W = id("1", 1);
const PLAN = { starter: id("7", 1), studio: id("7", 2) };

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.owner(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${U.owner}', 'o'), ('${U.admin}', 'a'), ('${U.x}', 'x'), ('${U.y}', 'y');
    insert into public.plans (id, name, slug, features) values
      ('${PLAN.starter}', 'S', 'starter', '{"client_links": 2, "team_seats": 1}'),
      ('${PLAN.studio}', '70', 'studio', '{"client_links": -1, "team_seats": 3}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W}', '${U.owner}', 'A', 'a');
    insert into public.workspace_members (workspace_id, user_id, role) values ('${W}', '${U.owner}', 'owner'), ('${W}', '${U.admin}', 'admin');
    insert into public.subscriptions (workspace_id, plan_id, status) values ('${W}', '${PLAN.starter}', 'active');
    -- Over the limit already, from before the locks.
    insert into public.deliveries (workspace_id, title, share_token, status) values
      ('${W}', 'r1', 't1', 'in_review'), ('${W}', 'r2', 't2', 'in_review'), ('${W}', 'r3', 't3', 'in_review'),
      ('${W}', 'old', 't4', 'archived');
    insert into public.deliveries (workspace_id, title, share_token, status, is_recovery) values ('${W}', 'rec', 't5', 'draft', true);
    set session_replication_role = origin;
  `);
}, 120_000);
afterAll(() => db?.close());

const run = async (role: ApiRole, who: string | null, ...sql: string[]) => (await db.asSteps(role, who, sql)).at(-1)!;
const member = (sql: string) => run("authenticated", U.owner, sql);
const server = (...sql: string[]) => run("service_role", null, ...sql);
const onStudio = `update public.subscriptions set plan_id = '${PLAN.studio}'`;
const join = (user: string) => `insert into public.workspace_members (workspace_id, user_id, role) values ('${W}', '${user}', 'editor')`;
const room = (n: number) =>
  `insert into public.deliveries (workspace_id, title, share_token) select '${W}', 'n', 'n' || g from generate_series(1, ${n}) g`;

describe("members can't write what the server sells", () => {
  it.each([
    ["a workspace", `insert into public.workspaces (owner_id, brand_name, slug) values ('${U.owner}', 'x', 'x')`],
    ["deleting a workspace", `delete from public.workspaces where id = '${W}'`],
    ["an invitation", `insert into public.workspace_invitations (workspace_id, inviter_id, email, role) values ('${W}', '${U.owner}', 'z', 'admin')`],
    ["a membership", join(U.x)],
    ["a room", room(1)],
    ["a share link", `insert into public.share_links (workspace_id, delivery_id, label) select workspace_id, id, 'x' from public.deliveries where share_token = 't1'`],
    ["a password", `update public.deliveries set passcode_hash = 'x' where share_token = 't1'`],
    ["no expiry", `update public.deliveries set expires_at = now() + interval '9 years' where share_token = 't1'`],
    ["download alerts", `update public.deliveries set notify_on_download = not notify_on_download where share_token = 't1'`],
    ["Silo state", `update public.deliveries set silo_status = 'archived' where share_token = 't1'`],
    ["the account type", `update public.workspaces set account_type = 'studio'`],
    ["a custom domain", `update public.workspaces set custom_domain = 'x.example'`],
    ["the address", `update public.workspaces set slug = 'mine'`],
  ])("%s", async (_label, sql) => {
    expect((await member(sql)).code).toBe("42501");
  });

  it("even when an old migration granted the privilege back", async () => {
    await db.owner("grant insert on public.workspaces, public.share_links to authenticated");
    try {
      const outcome = await member(`insert into public.workspaces (owner_id, brand_name, slug) values ('${U.owner}', 'x', 'x')`);
      expect(outcome.error).toMatch(/done by the server/);
    } finally {
      await db.owner("revoke insert on public.workspaces, public.share_links from authenticated");
    }
  });

  it("but still edit and delete what's theirs", async () => {
    expect((await member(`update public.workspaces set brand_name = 'Z', accent_color = '#fff'`)).affected).toBe(1);
    expect((await member(`update public.deliveries set title = 'x' where share_token = 't1'`)).affected).toBe(1);
    // Its share link goes with it, by cascade.
    expect((await member(`delete from public.deliveries where share_token = 't1'`)).affected).toBe(1);
  });
});

describe("rooms", () => {
  it("stop at the plan's limit, also out of the archive or the recovery room", async () => {
    for (const sql of [
      room(1),
      `update public.deliveries set status = 'in_review' where share_token = 't4'`,
      `update public.deliveries set status = 'in_review' where share_token = 't5'`,
    ]) {
      expect((await server(sql)).error).toMatch(/room_limit_reached/);
    }
  });

  it("over the limit can still be renamed, approved and archived", async () => {
    for (const set of ["title = 'q'", "status = 'approved'", "status = 'archived'"]) {
      expect((await server(`update public.deliveries set ${set} where share_token = 't1'`)).affected, set).toBe(1);
    }
  });

  it("don't count the recovery room or archived ones", async () => {
    const outcome = await server(
      `update public.deliveries set status = 'archived' where share_token in ('t1', 't2')`,
      room(1)
    );
    expect(outcome.error).toBeUndefined();
  });

  it("are unlimited on an unlimited plan", async () => {
    expect((await server(onStudio, room(10))).affected).toBe(10);
  });
});

describe("seats", () => {
  it("are counted when someone joins, the owner's included", async () => {
    expect((await server(join(U.x))).error).toMatch(/seat_limit_reached/);
    expect((await server(onStudio, join(U.x))).affected).toBe(1);
    expect((await server(onStudio, join(U.x), join(U.y))).error).toMatch(/seat_limit_reached/);
  });

  it("follow an override, the grace period and its end", async () => {
    const failed = (interval: string) => `update public.subscriptions set status = 'past_due', grace_ends_at = now() + interval '${interval}'`;
    expect((await server(`insert into public.workspace_features values ('${W}', '{"team_seats": 9}')`, join(U.x))).affected).toBe(1);
    expect((await server(onStudio, failed("1 day"), join(U.x))).affected).toBe(1);
    expect((await server(onStudio, failed("-1 day"), join(U.x))).error).toMatch(/seat_limit_reached/);
  });

  it("don't limit changing a role", async () => {
    expect((await member(`update public.workspace_members set role = 'viewer' where user_id = '${U.admin}'`)).affected).toBe(1);
  });
});

it("an owner has at most six workspaces", async () => {
  const make = (n: number) =>
    `insert into public.workspaces (owner_id, brand_name, slug) select '${U.owner}', 'x', 'x' || g from generate_series(1, ${n}) g`;
  expect((await server(make(5))).affected).toBe(5);
  expect((await server(make(6))).error).toMatch(/workspace_limit_reached/);
});
