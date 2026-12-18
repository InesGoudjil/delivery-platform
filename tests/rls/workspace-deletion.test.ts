import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./supabase-test-db";

/** 20261209120000_workspace_deletion.sql: a deleted workspace disappears at once. */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { owner: id("0", 1), admin: id("0", 2) };
const W = { gone: id("1", 1), kept: id("1", 2) };

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  const both = (sql: (w: string, n: number) => string) => Object.values(W).map(sql).join(";");
  await db.owner(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${U.owner}', 'o'), ('${U.admin}', 'a');
    insert into public.plans (name, slug, features) values ('S', 'starter', '{"client_links": -1, "team_seats": 5}');
    ${both((w, n) => `
      insert into public.workspaces (id, owner_id, brand_name, slug) values ('${w}', '${U.owner}', 'W', 'w${n}');
      insert into public.workspace_members (workspace_id, user_id, role) values ('${w}', '${U.owner}', 'owner'), ('${w}', '${U.admin}', 'admin');
      insert into public.deliveries (workspace_id, title, share_token) values ('${w}', 'r', 't${n}');
      insert into public.clients (workspace_id, name) values ('${w}', 'c');
      insert into public.subscriptions (workspace_id, plan_id) select '${w}', id from public.plans;
      insert into public.portfolios (workspace_id, slug, title, is_published) values ('${w}', 'p${n}', 'p', true)`)};
    update public.workspaces set deletion_requested_at = now() where id = '${W.gone}';
    set session_replication_role = origin;
  `);
}, 120_000);
afterAll(() => db?.close());

const as = (user: string, sql: string) => db.as("authenticated", user, sql);

describe("a deleted workspace", () => {
  it.each(["deliveries", "clients", "subscriptions", "workspaces"])("hides its %s from the owner and members", async (table) => {
    const column = table === "workspaces" ? "id" : "workspace_id";
    for (const user of [U.owner, U.admin]) {
      const rows = (await as(user, `select ${column} as w from public.${table}`)).rows.map((r) => r.w);
      expect(rows, user).not.toContain(W.gone);
      if (!(table === "subscriptions" && user === U.admin)) expect(rows, user).toContain(W.kept);
    }
  });

  it("can't be changed, and can't be brought back by its owner", async () => {
    for (const set of ["brand_name = 'x'", "deletion_requested_at = null"]) {
      const outcome = await as(U.owner, `update public.workspaces set ${set} where id = '${W.gone}'`);
      expect(outcome.error || outcome.affected === 0, set).toBeTruthy();
    }
    expect((await as(U.owner, `update public.deliveries set title = 'x' where workspace_id = '${W.gone}'`)).affected).toBe(0);
    expect((await as(U.admin, `update public.workspace_members set role = 'viewer' where workspace_id = '${W.gone}'`)).affected).toBe(0);
  });

  it("can't be deleted or marked through the API", async () => {
    expect((await as(U.owner, `update public.workspaces set deletion_requested_at = now() where id = '${W.kept}'`)).error).toBeTruthy();
    expect((await as(U.owner, `delete from public.workspaces where id = '${W.kept}'`)).error).toBeTruthy();
  });

  it("stays readable for the server, and comes back when the server says so", async () => {
    const steps = await db.asSteps("service_role", null, [
      `select 1 from public.deliveries where workspace_id = '${W.gone}'`,
      `update public.workspaces set deletion_requested_at = null where id = '${W.gone}'`,
      `set local role authenticated`,
      `select set_config('request.jwt.claim.sub', '${U.owner}', true), set_config('request.jwt.claim.role', 'authenticated', true)`,
      `select 1 from public.workspaces where id = '${W.gone}'`,
    ]);
    expect(steps[0].rows).toHaveLength(1);
    expect(steps[4].rows).toHaveLength(1);
  });

  it("keeps the other workspace working", async () => {
    expect((await as(U.admin, `update public.deliveries set title = 'x' where workspace_id = '${W.kept}'`)).affected).toBe(1);
  });

  it("keeps its address taken", async () => {
    const outcome = await db.as("service_role", null, `insert into public.workspaces (owner_id, brand_name, slug) values ('${U.admin}', 'x', 'w0')`);
    expect(outcome.code).toBe("23505");
  });
});
