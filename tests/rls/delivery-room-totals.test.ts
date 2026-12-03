import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, wasBlocked, type TestDatabase } from "./supabase-test-db";

/** 20261217120000_delivery_room_totals.sql: the client room's counts for the whole delivery. */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = id("0", 1);
const W = { a: id("1", 1), b: id("1", 2) };
const D = { a: id("3", 1), b: id("3", 2) };
const A = {
  film: id("4", 1), // video, approved, active v2 with HLS
  photo: id("4", 2), // photo, not approved
  pending: id("4", 3), // only a pending upload: hidden from guests
  failed: id("4", 4), // only a failed upload: hidden from guests
  trashed: id("4", 5), // in Trash: never counted
  stray: id("4", 6), // delivery A's id but workspace B's row: never counted
};
const key = (w: string, d: string, a: string, n: number) => `private/workspaces/${w}/deliveries/${d}/assets/${a}/v${n}/f.mov`;

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.owner(`
    reset role;
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${U}', 'o');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W.a}', '${U}', 'A', 'a'), ('${W.b}', '${U}', 'B', 'b');
    insert into public.deliveries (id, workspace_id, title, share_token, status) values
      ('${D.a}', '${W.a}', 'A', 'tok-a', 'in_review'), ('${D.b}', '${W.b}', 'B', 'tok-b', 'in_review');
    insert into public.assets (id, workspace_id, delivery_id, title, type, is_archived, is_approved) values
      ('${A.film}', '${W.a}', '${D.a}', 'Film', 'video', false, true),
      ('${A.photo}', '${W.a}', '${D.a}', 'Photo', 'photo_gallery', false, false),
      ('${A.pending}', '${W.a}', '${D.a}', 'Pending', 'photo_gallery', false, false),
      ('${A.failed}', '${W.a}', '${D.a}', 'Failed', 'video', false, false),
      ('${A.trashed}', '${W.a}', '${D.a}', 'Old', 'video', true, true),
      ('${A.stray}', '${W.b}', '${D.a}', 'Stray', 'video', false, true);
    insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, transcoding_status, is_active_version) values
      ('${A.film}', 1, '${key(W.a, D.a, A.film, 1)}', 1000, 'ready', false),
      ('${A.film}', 2, '${key(W.a, D.a, A.film, 2)}', 2000, 'ready', true),
      ('${A.photo}', 1, '${key(W.a, D.a, A.photo, 1)}', 300, 'ready', true),
      ('${A.pending}', 1, '${key(W.a, D.a, A.pending, 1)}', 40, 'pending', false),
      ('${A.failed}', 1, '${key(W.a, D.a, A.failed, 1)}', 50, 'failed', true),
      ('${A.trashed}', 1, '${key(W.a, D.a, A.trashed, 1)}', 7, 'ready', true),
      ('${A.stray}', 1, '${key(W.b, D.a, A.stray, 1)}', 9, 'ready', true);
    set session_replication_role = origin;
  `);
}, 180_000);
afterAll(() => db?.close());

const totals = async (includeUnconfirmed: boolean) =>
  (
    await db.owner(
      `set role service_role; select * from public.delivery_room_totals('${D.a}', ${includeUnconfirmed})`
    )
  )[0];

describe("delivery_room_totals", () => {
  it("counts what a guest sees: confirmed files of the delivery's workspace, not in Trash", async () => {
    const row = await totals(false);
    expect(Number(row.total_count)).toBe(2);
    expect(Number(row.approved_count)).toBe(1);
    expect(Number(row.video_count)).toBe(1);
    expect(Number(row.photo_count)).toBe(1);
    // Active versions only: the film's v2 (2000), not v1.
    expect(Number(row.total_size_bytes)).toBe(2300);
  });

  it("counts every file for members, uploads still pending or failed included", async () => {
    const row = await totals(true);
    expect(Number(row.total_count)).toBe(4);
    expect(Number(row.video_count)).toBe(2);
    expect(Number(row.photo_count)).toBe(2);
    // The pending file has no active version yet; the failed one's active version counts.
    expect(Number(row.total_size_bytes)).toBe(2350);
  });

  it("is zero for an unknown delivery", async () => {
    const row = (
      await db.owner(`set role service_role; select * from public.delivery_room_totals('${id("3", 9)}')`)
    )[0];
    expect(Number(row.total_count)).toBe(0);
    expect(Number(row.total_size_bytes)).toBe(0);
  });

  it("can't be called from the browser", async () => {
    expect(wasBlocked(await db.as("anon", null, `select * from public.delivery_room_totals('${D.a}')`))).toBe(true);
    expect(wasBlocked(await db.as("authenticated", U, `select * from public.delivery_room_totals('${D.a}')`))).toBe(true);
  });
});
