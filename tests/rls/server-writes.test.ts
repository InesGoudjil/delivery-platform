import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCoreServices } from "@/core/container";
import { createTestDatabase, type ApiRole, type TestDatabase } from "./supabase-test-db";

/**
 * Workspaces, rooms, link settings and memberships are written by the server (service role), so
 * the database can stop members writing them directly. The real services run here against the
 * real migrations: every query goes through a small Supabase client that runs it as the session
 * it came from.
 */

const U = {
  owner: "00000000-0000-4000-8000-000000000001",
  invitee: "00000000-0000-4000-8000-000000000002",
  fresh: "00000000-0000-4000-8000-000000000003",
  other: "00000000-0000-4000-8000-000000000004",
};
const W = { a: "10000000-0000-4000-8000-000000000001", b: "10000000-0000-4000-8000-000000000002" };
const D = { room: "30000000-0000-4000-8000-000000000001", other: "30000000-0000-4000-8000-000000000002" };
const C = { b: "50000000-0000-4000-8000-000000000002" };
const PLAN = { starter: "70000000-0000-4000-8000-000000000001", studio: "70000000-0000-4000-8000-000000000002" };

type Write = { role: ApiRole; table: string; op: string; columns: string[] };

const literal = (value: unknown): string => {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return `'${text.replace(/'/g, "''")}'`;
};

/** The part of supabase-js these services use. */
function clientFor(db: TestDatabase, role: ApiRole, userId: string | null, writes: Write[]): any {
  const from = (table: string) => {
    let op = "select";
    let values: Record<string, unknown> = {};
    let tail = "";
    const where: string[] = [];
    const run = async (mode: "many" | "single" | "maybe") => {
      const columns = Object.keys(values).filter((key) => values[key] !== undefined);
      const filter = where.length ? ` where ${where.join(" and ")}` : "";
      const sql =
        op === "insert"
          ? `insert into public.${table} (${columns.join(", ")}) values (${columns.map((c) => literal(values[c])).join(", ")}) returning *`
          : op === "update"
            ? `update public.${table} set ${columns.map((c) => `${c} = ${literal(values[c])}`).join(", ")}${filter} returning *`
            : op === "delete"
              ? `delete from public.${table}${filter} returning *`
              : `select * from public.${table}${filter}${tail}`;
      if (op !== "select") writes.push({ role, table, op, columns });
      try {
        const rows = await db.owner(
          `select set_config('request.jwt.claim.sub', ${literal(userId ?? "")}, false);
           select set_config('request.jwt.claim.role', '${role}', false);
           set role ${role}; ${sql}`
        );
        if (mode === "many") return { data: rows, error: null };
        if (mode === "single" && rows.length !== 1) return { data: null, error: { code: "PGRST116", message: "no rows" } };
        return { data: rows[0] ?? null, error: null };
      } catch (err: any) {
        return { data: null, error: { code: err.code, message: err.message } };
      }
    };
    const query: any = {
      select: () => query,
      insert: (v: any) => ((op = "insert"), (values = v), query),
      update: (v: any) => ((op = "update"), (values = v), query),
      delete: () => ((op = "delete"), query),
      eq: (c: string, v: unknown) => (where.push(`${c} = ${literal(v)}`), query),
      gt: (c: string, v: unknown) => (where.push(`${c} > ${literal(v)}`), query),
      lte: (c: string, v: unknown) => (where.push(`${c} <= ${literal(v)}`), query),
      is: (c: string, v: unknown) => (where.push(`${c} is ${literal(v)}`), query),
      in: (c: string, v: unknown[]) => (where.push(`${c} in (${v.map(literal).join(", ")})`), query),
      order: (c: string, o?: { ascending?: boolean }) => (
        (tail += `${tail ? "," : " order by"} ${c}${o?.ascending === false ? " desc" : ""}`), query
      ),
      limit: (n: number) => ((tail += ` limit ${n}`), query),
      single: () => run("single"),
      maybeSingle: () => run("maybe"),
      then: (resolve: any, reject: any) => run("many").then(resolve, reject),
    };
    return query;
  };
  return { from };
}

describe.each([
  ["with the recovery room migration", [] as string[]],
  ["before the newest migrations", ["202612031", "20261204", "20261205", "20261206", "20261207", "20261208", "20261209", "20261210", "20261211", "20261212", "20261213", "20261215"]],
])("server writes, %s", (_label, skip) => {
  let db: TestDatabase;
  const writes: Write[] = [];
  const servicesFor = (userId: string) =>
    createCoreServices(clientFor(db, "authenticated", userId, writes), {
      adminSupabase: clientFor(db, "service_role", null, writes),
    }).services;
  const one = async (sql: string) => (await db.owner(sql))[0];

  beforeAll(async () => {
    db = await createTestDatabase({ skip });
    await db.owner(`
      set session_replication_role = replica;
      insert into auth.users (id, email) values
        ('${U.owner}', 'owner@test'), ('${U.invitee}', 'invitee@test'), ('${U.fresh}', 'fresh@test'), ('${U.other}', 'other@test');
      insert into public.user_profiles (id) values ('${U.owner}'), ('${U.invitee}'), ('${U.fresh}'), ('${U.other}');
      insert into public.plans (id, name, slug, features) values
        ('${PLAN.starter}', 'Super 8', 'starter', '{"client_links": 1, "team_seats": 1}'),
        ('${PLAN.studio}', '70mm', 'studio', '{"client_links": -1, "team_seats": 2}');
      insert into public.workspaces (id, owner_id, brand_name, slug) values
        ('${W.a}', '${U.owner}', 'A', 'taken'), ('${W.b}', '${U.other}', 'B', 'studio-b');
      insert into public.workspace_members (workspace_id, user_id, role) values
        ('${W.a}', '${U.owner}', 'owner'), ('${W.b}', '${U.other}', 'owner');
      insert into public.subscriptions (workspace_id, plan_id, status) values
        ('${W.a}', '${PLAN.starter}', 'active'), ('${W.b}', '${PLAN.starter}', 'active');
      insert into public.clients (id, workspace_id, name) values ('${C.b}', '${W.b}', 'Client of B');
      set session_replication_role = origin;
      insert into public.deliveries (id, workspace_id, title, share_token) values
        ('${D.room}', '${W.a}', 'Room', 'token-a'), ('${D.other}', '${W.b}', 'Room B', 'token-b');
    `);
  }, 120_000);
  afterAll(() => db?.close());

  const onPlan = (plan: string) =>
    db.owner(`update public.subscriptions set plan_id = '${plan}' where workspace_id = '${W.a}'`);

  it("gives a user without a workspace one, with its owner, at a free address", async () => {
    const services = servicesFor(U.fresh);
    const workspace = await services.workspace.getOrCreateWorkspace(U.fresh, "Taken");
    // "taken" belongs to someone whose workspace this user can't see.
    expect(workspace.slug).toBe("taken-1");
    expect(await one(`select role from public.workspace_members where workspace_id = '${workspace.id}'`)).toEqual({ role: "owner" });
    expect((await services.workspace.getOrCreateWorkspace(U.fresh)).id).toBe(workspace.id);
  });

  it("creates another workspace for an owner on a plan with team seats", async () => {
    await onPlan(PLAN.studio);
    const services = servicesFor(U.owner);
    const workspace = await services.workspace.createTeamWorkspace(U.owner, "Second brand");
    expect(await one(`select owner_id from public.workspaces where id = '${workspace.id}'`)).toEqual({ owner_id: U.owner });
    expect(await one(`select count(*)::int as n from public.workspace_members where workspace_id = '${workspace.id}'`)).toEqual({ n: 1 });
  });

  it("creates a room, and refuses another studio's client", async () => {
    await onPlan(PLAN.studio);
    const services = servicesFor(U.owner);
    expect((await services.delivery.createDelivery({ workspaceId: W.a, title: "New", expiresAt: "2030-01-01" })).title).toBe("New");
    await expect(
      services.delivery.createDelivery({ workspaceId: W.a, title: "Steal", clientId: C.b })
    ).rejects.toThrow(/Client not found/);
  });

  it("changes link settings, and never a room of another workspace", async () => {
    const services = servicesFor(U.owner);
    const changed = await services.delivery.updateLinkSettings(
      { id: D.room, workspaceId: W.a },
      { passcodeHash: "hash", isDownloadAllowed: true, title: "ignored" } as any
    );
    expect(changed).toMatchObject({ passcodeHash: "hash", isDownloadAllowed: true, title: "Room" });
    // The main share link mirrors the room's settings.
    expect(await one(`select passcode_hash, can_download from public.share_links where delivery_id = '${D.room}'`)).toEqual({
      passcode_hash: "hash",
      can_download: true,
    });
    const token = (await services.delivery.regenerateShareToken({ id: D.room, workspaceId: W.a })).shareToken;
    expect(token).toMatch(/^[a-f0-9]{32}$/);

    await expect(
      services.delivery.updateLinkSettings({ id: D.other, workspaceId: W.a }, { passcodeHash: null, isDownloadAllowed: true })
    ).rejects.toThrow();
    expect(await one(`select share_token, is_download_allowed as open from public.deliveries where id = '${D.other}'`)).toEqual({
      share_token: "token-b",
      open: false,
    });
  });

  it("restores into one recovery room, also for a studio at its room limit", async () => {
    await onPlan(PLAN.starter);
    const services = servicesFor(U.owner);
    const before = await services.subscription.canCreateProject(W.a);
    expect(before.allowed).toBe(false);

    const room = await services.delivery.findOrCreateRecoveryDelivery(W.a);
    expect((await services.delivery.findOrCreateRecoveryDelivery(W.a)).id).toBe(room.id);
    const after = await services.subscription.canCreateProject(W.a);
    expect(after.currentCount).toBe(before.currentCount + (skip.length ? 1 : 0));
  });

  it("adds a member while there's a seat, then refuses", async () => {
    await onPlan(PLAN.studio);
    const services = servicesFor(U.owner);
    const invite = await services.member.inviteMember(W.a, U.owner, "invitee@test", "editor");
    const accept = (email: string, id: string, token: string) =>
      servicesFor(id).member.acceptInvitation(token, { id, email, emailConfirmedAt: "2026-01-01" });

    await onPlan(PLAN.starter); // the plan changed between the invitation and the click
    await expect(accept("invitee@test", U.invitee, invite.token)).rejects.toThrow(/no free seat/);
    expect(await one(`select status from public.workspace_invitations where id = '${invite.id}'`)).toEqual({ status: "pending" });

    await onPlan(PLAN.studio);
    expect((await accept("invitee@test", U.invitee, invite.token)).role).toBe("editor");
  });

  it("wrote none of it with a member's session", () => {
    const guarded = (w: Write) =>
      (["workspaces", "workspace_invitations", "workspace_members", "share_links", "subscriptions"].includes(w.table) &&
        !(w.table === "workspaces" && w.op === "update")) ||
      (w.table === "deliveries" && w.op === "insert") ||
      w.columns.some((c) => ["passcode_hash", "share_token", "expires_at", "is_recovery"].includes(c));
    expect(writes.filter((w) => w.role === "authenticated" && guarded(w))).toEqual([]);
    expect(writes.filter((w) => w.role === "service_role").length).toBeGreaterThan(8);
  });
});

describe("the recovery room flag", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    // Rooms from before the migration.
    db = await createTestDatabase({ skip: ["20261203120000", "20261204"] });
    await db.owner(`
      set session_replication_role = replica;
      insert into auth.users (id, email) values ('${U.owner}', 'owner@test');
      insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W.a}', '${U.owner}', 'A', 'a');
      insert into public.workspace_members (workspace_id, user_id, role) values ('${W.a}', '${U.owner}', 'owner');
      insert into public.deliveries (workspace_id, title, description, status, share_token, created_at) values
        ('${W.a}', 'Recovered files', 'Files restored from Trash after their delivery was deleted.', 'draft', 'first', now() - interval '2 days'),
        ('${W.a}', 'Recovered files', 'Files restored from Trash after their delivery was deleted.', 'draft', 'second', now()),
        ('${W.a}', 'Recovered files', 'My own room', 'draft', 'own', now() - interval '9 days'),
        ('${W.a}', 'Recovered files', 'Files restored from Trash after their delivery was deleted.', 'in_review', 'used', now() - interval '9 days');
      set session_replication_role = origin;
    `);
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { MIGRATIONS_DIR } = await import("./supabase-test-db");
    const sql = readFileSync(join(MIGRATIONS_DIR, "20261203120000_recovery_rooms.sql"), "utf8");
    await db.owner(sql);
    // Run again after a member took the title: it must not flag anything new.
    await db.owner(`update public.deliveries set is_recovery = false where share_token = 'first'`);
    await db.owner(sql);
    await db.owner(`update public.deliveries set is_recovery = true where share_token = 'first'`);
  }, 120_000);
  afterAll(() => db?.close());

  it("marks one room per workspace, the one the app made first", async () => {
    expect(await db.owner("select share_token from public.deliveries where is_recovery")).toEqual([{ share_token: "first" }]);
  });

  it("can't be set or moved by members", async () => {
    const as = (sql: string) => db.as("authenticated", U.owner, sql);
    const set = await as(`update public.deliveries set is_recovery = true where share_token = 'own'`);
    const unset = await as(`update public.deliveries set is_recovery = false where share_token = 'first'`);
    const insert = await as(
      `insert into public.deliveries (workspace_id, title, share_token, is_recovery) values ('${W.a}', 'x', 'x', true)`
    );
    for (const outcome of [set, unset, insert]) expect(outcome.error).toBeTruthy();
    expect((await as(`update public.deliveries set title = 'Renamed' where share_token = 'first'`)).affected).toBe(1);
  });

  it("exists once per workspace", async () => {
    const second = await db.as(
      "service_role", null,
      `insert into public.deliveries (workspace_id, title, share_token, status, is_recovery) values ('${W.a}', 'x', 'x', 'draft', true)`
    );
    expect(second.code).toBe("23505");
  });
});
