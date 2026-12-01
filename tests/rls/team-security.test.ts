import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, wasBlocked, type TestDatabase } from "./supabase-test-db";

/** 20261215120000_team_security.sql: the team's rules hold for direct API calls too. */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { owner: id("0", 1), admin: id("0", 2), editor: id("0", 3), viewer: id("0", 4), invitee: id("0", 5) };
const W = id("1", 1);
const PLAN = id("7", 1);

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.owner(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ${Object.values(U).map((u) => `('${u}', '${u}@t')`).join(", ")};
    insert into public.plans (id, name, slug, features) values ('${PLAN}', '70mm', 'studio', '{"team_seats": 5}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W}', '${U.owner}', 'A', 'a');
    insert into public.subscriptions (workspace_id, plan_id, status) values ('${W}', '${PLAN}', 'active');
    insert into public.workspace_members (workspace_id, user_id, role) values
      ('${W}', '${U.owner}', 'owner'), ('${W}', '${U.admin}', 'admin'), ('${W}', '${U.editor}', 'editor'), ('${W}', '${U.viewer}', 'viewer');
    insert into public.workspace_settings (workspace_id) values ('${W}') on conflict do nothing;
    set session_replication_role = origin;
  `);
}, 120_000);
afterAll(() => db?.close());

beforeEach(() =>
  db.owner(`
    update public.workspaces set suspended_at = null, deletion_requested_at = null;
    update public.workspace_members set read_only_at = null;
    delete from public.workspace_invitations;`)
);

const as = (user: string, sql: string) => db.as("authenticated", user, sql);
const invite = (inviter: string) =>
  `insert into public.workspace_invitations (workspace_id, inviter_id, email, role) values ('${W}', '${inviter}', '${inviter}@alt', 'admin')`;
const statuses = `select status from public.workspace_invitations`;

describe("invitations of someone who no longer manages the team", () => {
  it.each([
    ["removed", `delete from public.workspace_members where user_id = '${U.admin}'`],
    ["demoted", `update public.workspace_members set role = 'editor' where user_id = '${U.admin}'`],
    ["made read-only", `update public.workspace_members set read_only_at = now() where user_id = '${U.admin}'`],
  ])("are revoked when they're %s", async (_label, change) => {
    const steps = await db.asSteps("service_role", null, [invite(U.admin), change, statuses]);
    expect(steps[2].rows).toEqual([{ status: "revoked" }]);
  });

  it("are revoked when a member removes them through the API", async () => {
    await db.owner(invite(U.admin));
    const [removed] = await db.asSteps("authenticated", U.owner, [`delete from public.workspace_members where user_id = '${U.admin}'`]);
    expect(removed).toMatchObject({ affected: 1 });
  });

  it("stay for everyone else, the owner included", async () => {
    const steps = await db.asSteps("service_role", null, [
      invite(U.owner),
      invite(U.admin),
      `delete from public.workspace_members where user_id in ('${U.editor}', '${U.owner}')`,
      statuses,
    ]);
    expect(steps[3].rows).toEqual([{ status: "pending" }, { status: "pending" }]);
  });
});

describe("a closed workspace", () => {
  const join = `insert into public.workspace_members (workspace_id, user_id, role) values ('${W}', '${U.invitee}', 'editor')`;

  it.each(["suspended_at", "deletion_requested_at"])("lets nobody join (%s), the server included", async (column) => {
    const steps = await db.asSteps("service_role", null, [join, `delete from public.workspace_members where user_id = '${U.invitee}'`, `update public.workspaces set ${column} = now()`, join]);
    expect(steps[0].error).toBeUndefined();
    expect(steps[3].error).toMatch(/workspace_closed/);
  });

  it("freezes the team while suspended, but people may leave", async () => {
    await db.owner(`update public.workspaces set suspended_at = now()`);
    expect(wasBlocked(await as(U.admin, `delete from public.workspace_members where user_id = '${U.editor}'`))).toBe(true);
    expect(wasBlocked(await as(U.owner, `update public.workspace_members set role = 'admin' where user_id = '${U.viewer}'`))).toBe(true);
    expect(await as(U.editor, `delete from public.workspace_members where user_id = '${U.editor}'`)).toMatchObject({ affected: 1 });
  });

  it("can still be erased with its members and invitations", async () => {
    const steps = await db.asSteps("service_role", null, [invite(U.admin), `delete from public.workspaces where id = '${W}'`, statuses]);
    expect(steps[1]).toMatchObject({ affected: 1 });
    expect(steps[2].rows).toEqual([]);
  });
});

describe("settings and the notification history", () => {
  const change = `update public.workspace_settings set notify_comments = false where workspace_id = '${W}'`;
  const record = `insert into public.notification_logs (workspace_id, channel, status) values ('${W}', 'email', 'sent')`;

  it("settings are for owners and admins who aren't read-only", async () => {
    expect(await as(U.admin, change)).toMatchObject({ affected: 1 });
    expect(await as(U.owner, change)).toMatchObject({ affected: 1 });
    expect(wasBlocked(await as(U.editor, change))).toBe(true);
    await db.owner(`update public.workspace_members set read_only_at = now() where user_id = '${U.admin}'`);
    expect(wasBlocked(await as(U.admin, change))).toBe(true);
  });

  it("the history is written by the server only", async () => {
    for (const user of [U.owner, U.admin, U.editor, U.viewer]) expect(wasBlocked(await as(user, record))).toBe(true);
    expect(await db.as("service_role", null, record)).toMatchObject({ affected: 1 });
  });
});
