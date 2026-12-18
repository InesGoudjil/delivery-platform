import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./supabase-test-db";

/**
 * 20261216120000_storage_counter_deltas.sql: the triggers add and subtract each change instead of
 * recounting the workspace. After any mix of changes, the counter must equal a full recount.
 */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = id("0", 1);
const W = { a: id("1", 1), b: id("1", 2) };
const D = { a: id("3", 1), b: id("3", 2) };
const A = { film: id("4", 1), photo: id("4", 2), other: id("4", 3) };
const V = { film1: id("5", 1), film2: id("5", 2), photo: id("5", 3) };
const raw = (w: string, d: string, asset: string, n: number) =>
  `private/workspaces/${w}/deliveries/${d}/assets/${asset}/v${n}/master.mov`;

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
afterAll(() => db?.close());

const rows = (sql: string) => db.owner(`reset role; ${sql}`);

/** The stored counter and a fresh count (same rule as recalculate_workspace_storage), per workspace. */
async function counters(): Promise<Record<string, { stored: number; counted: number }>> {
  const result = await rows(`
    select w.id,
      w.storage_used_bytes::bigint::text as stored,
      coalesce((
        select sum(av.file_size_bytes)
             + sum(case when a.type <> 'photo_gallery' and av.hls_manifest_url is not null
                        then round(av.file_size_bytes * 0.35) else 0 end)
        from public.assets a
        join public.asset_versions av on av.asset_id = a.id and av.is_active_version = true
        where a.workspace_id = w.id and a.is_archived = false
      ), 0)::bigint::text as counted
    from public.workspaces w order by w.id`);
  return Object.fromEntries(result.map((r: any) => [r.id, { stored: Number(r.stored), counted: Number(r.counted) }]));
}

async function expectExact() {
  const all = await counters();
  for (const ws of Object.values(all)) expect(ws.stored).toBe(ws.counted);
  return all;
}

beforeEach(async () => {
  await rows(`
    set session_replication_role = replica;
    delete from public.share_links; delete from public.project_assets; delete from public.projects;
    delete from public.asset_versions; delete from public.assets; delete from public.deliveries;
    delete from public.workspace_members; delete from public.workspaces; delete from auth.users;
    insert into auth.users (id, email) values ('${U}', 'o');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W.a}', '${U}', 'A', 'a'), ('${W.b}', '${U}', 'B', 'b');
    insert into public.deliveries (id, workspace_id, title, share_token, status) values
      ('${D.a}', '${W.a}', 'A', 'tok-a', 'in_review'), ('${D.b}', '${W.b}', 'B', 'tok-b', 'in_review');
    insert into public.assets (id, workspace_id, delivery_id, title, type, is_archived) values
      ('${A.film}', '${W.a}', '${D.a}', 'Film', 'video', false),
      ('${A.photo}', '${W.a}', '${D.a}', 'Photo', 'photo_gallery', false);
    insert into public.asset_versions (id, asset_id, version_number, raw_file_url, hls_manifest_url, file_size_bytes, is_active_version) values
      ('${V.film1}', '${A.film}', 1, '${raw(W.a, D.a, A.film, 1)}', null, 1000, false),
      ('${V.film2}', '${A.film}', 2, '${raw(W.a, D.a, A.film, 2)}', 'https://s.test/m.m3u8', 2000, true),
      ('${V.photo}', '${A.photo}', 1, '${raw(W.a, D.a, A.photo, 1)}', null, 300, true);
    set session_replication_role = origin;
    select public.recalculate_workspace_storage('${W.a}');
    select public.recalculate_workspace_storage('${W.b}');
  `);
});

describe("storage counter deltas", () => {
  it("starts from the recount", async () => {
    const all = await expectExact();
    expect(all[W.a].stored).toBe(2000 + 700 + 300);
  });

  it("follows new versions, size changes, HLS arriving and switching the active version", async () => {
    await rows(`insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, is_active_version)
                values ('${A.photo}', 2, '${raw(W.a, D.a, A.photo, 2)}', 50, false)`);
    await expectExact();
    await rows(`update public.asset_versions set file_size_bytes = 2400 where id = '${V.film2}'`);
    await expectExact();
    await rows(`update public.asset_versions set hls_manifest_url = null where id = '${V.film2}'`);
    await expectExact();
    await rows(`update public.asset_versions set is_active_version = false where id = '${V.film2}'`);
    await expectExact();
    await rows(`update public.asset_versions set is_active_version = true where id = '${V.film1}'`);
    await expectExact();
    await rows(`update public.asset_versions set hls_manifest_url = 'https://s.test/1.m3u8' where id = '${V.film1}'`);
    const all = await expectExact();
    expect(all[W.a].stored).toBe(1000 + 350 + 300);
  });

  it("follows Trash, type changes and moves between workspaces", async () => {
    await rows(`update public.assets set is_archived = true where id = '${A.film}'`);
    expect((await expectExact())[W.a].stored).toBe(300);
    await rows(`update public.assets set is_archived = false where id = '${A.film}'`);
    await expectExact();
    await rows(`update public.assets set type = 'photo_gallery' where id = '${A.film}'`);
    expect((await expectExact())[W.a].stored).toBe(2000 + 300);
    await rows(`update public.assets set type = 'video', workspace_id = '${W.b}', delivery_id = '${D.b}' where id = '${A.film}'`);
    const all = await expectExact();
    expect(all[W.a].stored).toBe(300);
    expect(all[W.b].stored).toBe(2700);
  });

  it("follows deleted versions and deleted files, one or many at a time", async () => {
    await rows(`delete from public.asset_versions where id = '${V.photo}'`);
    expect((await expectExact())[W.a].stored).toBe(2700);
    await rows(`insert into public.assets (id, workspace_id, delivery_id, title, type) values ('${A.other}', '${W.a}', '${D.a}', 'O', 'video');
                insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, is_active_version)
                values ('${A.other}', 1, '${raw(W.a, D.a, A.other, 1)}', 40, true)`);
    expect((await expectExact())[W.a].stored).toBe(2740);
    await rows(`delete from public.assets where id in ('${A.film}', '${A.other}')`);
    expect((await expectExact())[W.a].stored).toBe(0);
  });

  it("leaves the counting to silo_commit while it runs", async () => {
    await rows(`
      begin;
      select set_config('cinespace.silo_commit', 'on', true);
      update public.assets set is_archived = true where id = '${A.photo}';
      select set_config('cinespace.silo_commit', 'off', true);
      commit;`);
    const before = (await counters())[W.a];
    expect(before.stored).toBe(3000);
    expect(before.counted).toBe(2700);
    await rows(`select public.recalculate_workspace_storage('${W.a}')`);
    await expectExact();
  });
});
