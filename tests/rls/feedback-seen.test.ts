import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, MIGRATIONS_DIR, type TestDatabase } from "./supabase-test-db";

/** Who has seen which notes (20261214120000_feedback_seen.sql). */
const SQL = readFileSync(join(MIGRATIONS_DIR, "20261214120000_feedback_seen.sql"), "utf8");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [owner, viewer, outsider, wA, wB, dA, aA, v1, v2] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id);
let db: TestDatabase;
const mark = (version: string, through: string, user = viewer) =>
  `insert into public.feedback_seen (user_id, asset_version_id, seen_through) values ('${user}', '${version}', ${through})
   on conflict (user_id, asset_version_id) do update set seen_through = excluded.seen_through`;
const READ = "select user_id, asset_version_id, seen_through from public.feedback_seen";

beforeAll(async () => {
  db = await createTestDatabase({ skip: ["20261214120000"] });
  await db.owner(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${owner}','o@t'), ('${viewer}','v@t'), ('${outsider}','x@t');
    insert into public.workspaces (id, owner_id, brand_name, slug) values
      ('${wA}','${owner}','A','a'), ('${wB}','${outsider}','B','b');
    -- The owner has no membership row: owner_id alone counts.
    insert into public.workspace_members (workspace_id, user_id, role) values
      ('${wA}','${viewer}','viewer'), ('${wB}','${outsider}','owner');
    insert into public.deliveries (id, workspace_id, title, share_token) values ('${dA}','${wA}','R','tok');
    insert into public.assets (id, workspace_id, delivery_id, title) values ('${aA}','${wA}','${dA}','Cut');
    insert into public.asset_versions (id, asset_id, version_number, raw_file_url, file_size_bytes, is_active_version) values
      ('${v1}','${aA}',1,'x',1,false), ('${v2}','${aA}',2,'x',1,true);
    insert into public.feedback (asset_version_id, author_name, comment_text) values ('${v1}','Client','Old');
    set session_replication_role = origin;
  `);
  await db.owner(SQL);
}, 120_000);
afterAll(() => db?.close());

describe("feedback_seen", () => {
  it("starts with existing notes seen, for this workspace's people only", async () => {
    const rows = await db.owner(READ);
    expect(rows.map((r) => [r.user_id, r.asset_version_id]).sort()).toEqual([[owner, v1], [viewer, v1]]);
  });

  it("a second run doesn't mark newer notes as seen", async () => {
    await db.owner(`delete from public.feedback_seen where user_id = '${viewer}'`);
    await db.owner(SQL);
    expect(await db.owner(READ)).toHaveLength(1);
  });

  it("shows a member only their own marks", async () => {
    expect((await db.as("authenticated", owner, READ)).rows).toHaveLength(1);
    expect((await db.as("authenticated", viewer, READ)).rows).toHaveLength(0);
    expect((await db.as("anon", null, READ)).error).toBeTruthy();
  });

  it("lets a viewer mark a file of their workspace", async () => {
    const [done, read] = await db.asSteps("authenticated", viewer, [mark(v2, "now()"), READ]);
    expect(done.error).toBeUndefined();
    expect(read.rows).toEqual([expect.objectContaining({ user_id: viewer, asset_version_id: v2 })]);
  });

  it("never moves back, and never past now", async () => {
    const outcomes = await db.asSteps("authenticated", viewer, [
      mark(v2, "'2026-01-02T00:00:00Z'"),
      mark(v2, "'2026-01-01T00:00:00Z'"),
      READ,
      mark(v2, "'2999-01-01T00:00:00Z'"),
      READ,
    ]);
    expect(new Date(outcomes[2].rows[0].seen_through).toISOString()).toBe("2026-01-02T00:00:00.000Z");
    expect(new Date(outcomes[4].rows[0].seen_through).getFullYear()).toBeLessThan(2999);
  });

  it("refuses outsiders, signed-out visitors and marks for someone else", async () => {
    expect((await db.as("authenticated", outsider, mark(v2, "now()", outsider))).code).toBe("42501");
    expect((await db.as("anon", null, mark(v2, "now()"))).code).toBe("42501");
    expect((await db.as("authenticated", owner, mark(v2, "now()"))).code).toBe("42501");
    expect((await db.as("authenticated", owner, "delete from public.feedback_seen")).code).toBe("42501");
  });
});
