import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { isWellFormedShortCode } from "@/core/entities/share-link";
import { createTestDatabase, shimForPglite, MIGRATIONS_DIR, type TestDatabase } from "./supabase-test-db";

/**
 * Short codes (20261128120000_share_link_short_codes.sql): the key of each share link's short
 * URL, /r/<code>. Made by the database only, replaced along with the token, never issued twice,
 * and readable by exactly the people who can read tokens.
 */

const MIGRATION = "20261128120000_share_link_short_codes.sql";
/** What the database makes: 10 characters, without 0/O, 1/I/l or o. */
const NEW_CODE = /^[2-9A-HJ-NP-Za-km-np-z]{10}$/;

const U = {
  ownerA: "00000000-0000-4000-8000-0000000000a1",
  viewerA: "00000000-0000-4000-8000-0000000000a2",
  adminA: "00000000-0000-4000-8000-0000000000a3",
  ownerB: "00000000-0000-4000-8000-0000000000b1",
};
const W = { a: "10000000-0000-4000-8000-00000000000a", b: "10000000-0000-4000-8000-00000000000b" };
const D = {
  // Made before the migration ran: the backfill gives its links their codes.
  old: "30000000-0000-4000-8000-0000000000a0",
  a: "30000000-0000-4000-8000-00000000000a",
  b: "30000000-0000-4000-8000-00000000000b",
  gone: "30000000-0000-4000-8000-0000000000a9",
};
const L = {
  oldPrimary: "c0000000-0000-4000-8000-0000000000a0",
  oldAgency: "c0000000-0000-4000-8000-0000000000a1",
  oldDeleted: "c0000000-0000-4000-8000-0000000000a2",
  agency: "c0000000-0000-4000-8000-0000000000a3",
  press: "c0000000-0000-4000-8000-0000000000a4",
  toDelete: "c0000000-0000-4000-8000-0000000000a5",
  restored: "c0000000-0000-4000-8000-0000000000a6",
};

/** The rows from before the migration, with the times the backfill must leave alone. */
const OLD_ROWS = `
  select id, updated_at from public.deliveries where id = '${D.old}'
  union all
  select id, updated_at from public.share_links where delivery_id = '${D.old}'
  order by id`;

let db: TestDatabase;
let oldRowsBefore: Record<string, any>[];

const owner = (sql: string) => db.owner(sql);
const as = (userId: string, sql: string) => db.as("authenticated", userId, sql);
const isPermissionDenied = (error?: string) => /permission denied/i.test(error ?? "");
const runMigration = () => owner(shimForPglite(readFileSync(join(MIGRATIONS_DIR, MIGRATION), "utf8")));

/** SQL run with triggers off, the way rows from before a migration (or a restore) were written. */
async function withTriggersOff(sql: string) {
  try {
    return await owner(`set session_replication_role = replica; ${sql}`);
  } finally {
    await owner("set session_replication_role = origin");
  }
}

async function linkRow(id: string) {
  const [row] = await owner(`select * from public.share_links where id = '${id}'`);
  return row;
}

async function primaryOf(deliveryId: string) {
  const [row] = await owner(`select * from public.share_links where delivery_id = '${deliveryId}' and is_primary`);
  return row;
}

async function retiredAs(code: string): Promise<string | undefined> {
  const [row] = await owner(`select reason from public.share_link_retired_codes where code = '${code}'`);
  return row?.reason;
}

beforeAll(async () => {
  db = await createTestDatabase();
  await withTriggersOff(`
    insert into auth.users (id, email) values
      ('${U.ownerA}', 'owner-a@test'), ('${U.viewerA}', 'viewer-a@test'), ('${U.adminA}', 'admin-a@test'),
      ('${U.ownerB}', 'owner-b@test');
    insert into public.plans (name, slug, features) values ('Free', 'starter', '{"client_links": -1, "team_seats": 9}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values
      ('${W.a}', '${U.ownerA}', 'Studio A', 'studio-a'), ('${W.b}', '${U.ownerB}', 'Studio B', 'studio-b');
    insert into public.workspace_members (workspace_id, user_id, role) values
      ('${W.a}', '${U.ownerA}', 'owner'), ('${W.a}', '${U.adminA}', 'admin'), ('${W.a}', '${U.viewerA}', 'viewer'),
      ('${W.b}', '${U.ownerB}', 'owner');
    insert into public.deliveries (id, workspace_id, title, share_token)
    values ('${D.old}', '${W.a}', 'Old delivery', 'old-share-token-0001');
    insert into public.share_links (id, workspace_id, delivery_id, token, label, is_primary, deleted_at, revoked_at)
    values
      ('${L.oldPrimary}', '${W.a}', '${D.old}', 'old-share-token-0001', 'Client link', true, null, null),
      ('${L.oldAgency}', '${W.a}', '${D.old}', 'old-agency-token-0001', 'Agency', false, null, null),
      ('${L.oldDeleted}', '${W.a}', '${D.old}', 'old-deleted-token-0001', 'Deleted', false, now(), now());
  `);
  oldRowsBefore = await owner(OLD_ROWS);

  // Like the first run on a real database: the backfill gives the rows above their codes.
  await runMigration();

  // Made after it: the triggers give every link its code.
  await owner(`
    insert into public.deliveries (id, workspace_id, title, share_token) values
      ('${D.a}', '${W.a}', 'Delivery A', 'share-token-a-0001'),
      ('${D.b}', '${W.b}', 'Delivery B', 'share-token-b-0001'),
      ('${D.gone}', '${W.a}', 'Deleted later', 'share-token-gone-0001');
    insert into public.share_links (id, workspace_id, delivery_id, token, label) values
      ('${L.agency}', '${W.a}', '${D.a}', 'agency-token-a-0001', 'Agency'),
      ('${L.press}', '${W.a}', '${D.a}', 'press-token-a-0001', 'Press'),
      ('${L.toDelete}', '${W.a}', '${D.a}', 'delete-token-a-0001', 'To delete');
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("short codes: the migration", () => {
  it("gives every live link from before it a code, and skips deleted ones", async () => {
    expect((await linkRow(L.oldPrimary)).short_code).toMatch(NEW_CODE);
    expect((await linkRow(L.oldAgency)).short_code).toMatch(NEW_CODE);
    expect((await linkRow(L.oldDeleted)).short_code).toBeNull();
  });

  it("changes no delivery and no link's updated_at", async () => {
    expect(await owner(OLD_ROWS)).toEqual(oldRowsBefore);
  });

  it("is safe to run again: every code stays as it was", async () => {
    const codes = "select id, short_code from public.share_links order by id";
    const before = await owner(codes);
    await runMigration();
    expect(await owner(codes)).toEqual(before);
  });
});

describe("short codes: new ones", () => {
  it("are made for a new delivery's primary link and for every added link", async () => {
    expect((await primaryOf(D.a)).short_code).toMatch(NEW_CODE);
    expect((await primaryOf(D.b)).short_code).toMatch(NEW_CODE);
    expect((await linkRow(L.agency)).short_code).toMatch(NEW_CODE);
  });

  it("are made by the database, whatever code is sent", async () => {
    const made = await db.as(
      "service_role",
      null,
      `insert into public.share_links (workspace_id, delivery_id, label, short_code)
       values ('${W.a}', '${D.a}', 'Picked', 'Picked2345') returning short_code`
    );
    expect(made.error).toBeUndefined();
    expect(made.rows[0].short_code).toMatch(NEW_CODE);
    expect(made.rows[0].short_code).not.toBe("Picked2345");
  });

  it("are 8 to 12 characters, and pass the app's own check", async () => {
    const [row] = await owner(`select public.new_share_link_code(8) as eight, public.new_share_link_code(12) as twelve`);
    expect(row.eight).toHaveLength(8);
    expect(row.twelve).toHaveLength(12);
    expect(isWellFormedShortCode(row.eight) && isWellFormedShortCode(row.twelve)).toBe(true);
    await expect(owner(`select public.new_share_link_code(7)`)).rejects.toThrow("8 to 12");
    await expect(owner(`select public.new_share_link_code(13)`)).rejects.toThrow("8 to 12");
  });

  it("are all different and use every character equally often", async () => {
    const SAMPLE = 10_000;
    const codes: string[] = (
      await owner(`select public.new_share_link_code() as code from generate_series(1, ${SAMPLE})`)
    ).map((row) => row.code);
    expect(codes.every((code) => NEW_CODE.test(code))).toBe(true);
    expect(new Set(codes).size).toBe(SAMPLE);

    const counts = new Map<string, number>();
    for (const code of codes) for (const char of code) counts.set(char, (counts.get(char) ?? 0) + 1);
    expect(counts.size).toBe(56);
    const expected = (SAMPLE * 10) / 56;
    const chiSquare = [...counts.values()].reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
    // 55 degrees of freedom: fair codes fail this about once in a million runs, while a modulo
    // bias (byte % 56 without throwing away bytes 224-255) scores over 1,000.
    expect(chiSquare).toBeLessThan(120);
  });

  it("are never one that's in use or retired", async () => {
    const live = (await primaryOf(D.a)).short_code;
    await owner(`insert into public.share_link_retired_codes (code, reason) values ('Retired234', 'rotated')`);
    const [row] = await owner(`select
      public.share_link_code_is_free('${live}') as live,
      public.share_link_code_is_free('Retired234') as retired,
      public.share_link_code_is_free('Unused2345') as unused`);
    expect(row).toEqual({ live: false, retired: false, unused: true });
  });

  it("are refused in any other shape, and twice, even with triggers off", async () => {
    await expect(
      withTriggersOff(`update public.share_links set short_code = 'short' where id = '${L.press}'`)
    ).rejects.toThrow("share_links_short_code_shape");
    const taken = (await linkRow(L.agency)).short_code;
    await expect(
      withTriggersOff(`update public.share_links set short_code = '${taken}' where id = '${L.press}'`)
    ).rejects.toThrow("share_links_short_code_key");
  });
});

describe("short codes: changes", () => {
  it("are replaced by New URL on a link, and the old one is retired", async () => {
    const before = await linkRow(L.agency);
    await owner(`update public.share_links set token = 'agency-token-a-0002' where id = '${L.agency}'`);
    const after = await linkRow(L.agency);
    expect(after.short_code).toMatch(NEW_CODE);
    expect(after.short_code).not.toBe(before.short_code);
    expect(await retiredAs(before.short_code)).toBe("rotated");
  });

  it("are replaced by New URL on the delivery, through the primary-link mirror", async () => {
    const before = await primaryOf(D.a);
    await owner(`update public.deliveries set share_token = 'share-token-a-0002' where id = '${D.a}'`);
    const after = await primaryOf(D.a);
    expect(after.token).toBe("share-token-a-0002");
    expect(after.short_code).toMatch(NEW_CODE);
    expect(after.short_code).not.toBe(before.short_code);
    expect(await retiredAs(before.short_code)).toBe("rotated");
  });

  it("stay through a rename, turning off and on, and becoming the main link", async () => {
    const { short_code: code } = await linkRow(L.press);
    await owner(`update public.share_links set label = 'Press team', revoked_at = now() where id = '${L.press}'`);
    await owner(`update public.share_links set revoked_at = null where id = '${L.press}'`);
    const previous = await primaryOf(D.a);
    await owner(`select public.set_primary_share_link('${L.press}')`);
    expect((await linkRow(L.press)).short_code).toBe(code);
    expect((await linkRow(previous.id)).short_code).toBe(previous.short_code);
    await owner(`select public.set_primary_share_link('${previous.id}')`);
  });

  it("can't be changed by hand, by an admin or by the server", async () => {
    const sql = `update public.share_links set short_code = 'Picked2345' where id = '${L.press}'`;
    expect((await as(U.adminA, sql)).error).toBeTruthy();
    expect((await db.as("service_role", null, sql)).error).toMatch(/changed by hand/);
  });

  it("stay on a deleted link, which still refuses every change", async () => {
    const { short_code: code } = await linkRow(L.toDelete);
    await owner(`update public.share_links set deleted_at = now(), revoked_at = now() where id = '${L.toDelete}'`);
    expect((await linkRow(L.toDelete)).short_code).toBe(code);
    await expect(
      owner(`update public.share_links set token = 'delete-token-a-0002' where id = '${L.toDelete}'`)
    ).rejects.toThrow();
  });

  it("are retired when their link goes with its delivery", async () => {
    const { short_code: code } = await primaryOf(D.gone);
    await owner(`delete from public.deliveries where id = '${D.gone}'`);
    expect(await retiredAs(code)).toBe("link_deleted");
  });

  it("come to a link written with triggers off on its next update", async () => {
    await withTriggersOff(`insert into public.share_links (id, workspace_id, delivery_id, token, label)
      values ('${L.restored}', '${W.a}', '${D.a}', 'restored-token-a-0001', 'Restored')`);
    expect((await linkRow(L.restored)).short_code).toBeNull();
    await owner(`update public.share_links set label = 'Restored link' where id = '${L.restored}'`);
    expect((await linkRow(L.restored)).short_code).toMatch(NEW_CODE);
  });
});

describe("short codes: on a database that's missing earlier migrations", () => {
  const TWO_FACTOR = "20261116150000";
  const ACCOUNT_SETTINGS = "20261116170000";
  const SOFT_DELETE = "20261119120000";
  const apply = (target: TestDatabase, file: string) =>
    target.owner(shimForPglite(readFileSync(join(MIGRATIONS_DIR, file), "utf8")));

  async function withMissing<T>(skip: string[], run: (partial: TestDatabase) => Promise<T>): Promise<T> {
    const partial = await createTestDatabase({ skip });
    try {
      // A link from before the migration, written with triggers off, as a restore would.
      await partial.owner(`
        set session_replication_role = replica;
        insert into auth.users (id, email) values ('${U.ownerA}', 'owner-a@test');
        insert into public.workspaces (id, owner_id, brand_name, slug)
          values ('${W.a}', '${U.ownerA}', 'Studio A', 'studio-a');
        insert into public.deliveries (id, workspace_id, title, share_token)
          values ('${D.a}', '${W.a}', 'Delivery A', 'share-token-a-0001');
        insert into public.share_links (id, workspace_id, delivery_id, token, label)
          values ('${L.agency}', '${W.a}', '${D.a}', 'partial-token-0001', 'Agency');
        set session_replication_role = origin;
      `);
      return await run(partial);
    } finally {
      await partial.close();
    }
  }

  const codeOf = async (target: TestDatabase) =>
    (await target.owner(`select short_code from public.share_links where id = '${L.agency}'`))[0].short_code as string | null;

  it.each([
    ["two-factor sign-in", [TWO_FACTOR]],
    ["two-factor sign-in and account settings", [TWO_FACTOR, ACCOUNT_SETTINGS]],
    ["share-link soft delete", [SOFT_DELETE]],
    ["all three", [TWO_FACTOR, ACCOUNT_SETTINGS, SOFT_DELETE]],
  ])("applies without %s, and gives links their codes", (_name, skip) =>
    withMissing(skip, async (partial) => {
      await apply(partial, MIGRATION);
      expect(await codeOf(partial)).toMatch(NEW_CODE);
      const denied = await partial.as("authenticated", U.ownerA, "select * from public.share_link_retired_codes");
      expect(isPermissionDenied(denied.error)).toBe(true);
    })
  , 60_000);

  it("gets the two-factor policy when that migration is applied later", () =>
    withMissing([TWO_FACTOR], async (partial) => {
      const policies = async () =>
        (
          await partial.owner(`select count(*)::int as n from pg_policies
            where schemaname = 'public' and tablename = 'share_link_retired_codes'
              and policyname = 'Two-factor sign-in finished' and permissive = 'RESTRICTIVE'`)
        )[0].n;
      expect(await policies()).toBe(0);
      await apply(partial, "20261116150000_two_factor_sign_in.sql");
      expect(await policies()).toBe(1);
    })
  , 60_000);

  it("keeps its codes when the soft-delete migration is applied later", () =>
    withMissing([SOFT_DELETE], async (partial) => {
      await apply(partial, MIGRATION);
      const code = await codeOf(partial);
      await apply(partial, "20261119120000_share_links_soft_delete.sql");
      await partial.owner(`update public.share_links set deleted_at = now(), revoked_at = now() where id = '${L.agency}'`);
      expect(await codeOf(partial)).toBe(code);
      await expect(
        partial.owner(`update public.share_links set label = 'Renamed' where id = '${L.agency}'`)
      ).rejects.toThrow("deleted share link");
    })
  , 60_000);
});

describe("short codes: who can read them", () => {
  it("are visible to the workspace's members, like tokens, and to nobody else", async () => {
    const read = (userId: string) =>
      as(userId, `select short_code from public.share_links where workspace_id = '${W.a}'`);
    const viewer = await read(U.viewerA);
    expect(viewer.error).toBeUndefined();
    expect(viewer.rows.length).toBeGreaterThan(0);
    expect((await read(U.ownerB)).rows).toEqual([]);
    expect(isPermissionDenied((await db.as("anon", null, `select short_code from public.share_links`)).error)).toBe(true);
  });

  it("that were retired can be read by the server only", async () => {
    const sql = "select count(*)::int as n from public.share_link_retired_codes";
    expect(isPermissionDenied((await db.as("anon", null, sql)).error)).toBe(true);
    expect(isPermissionDenied((await as(U.ownerA, sql)).error)).toBe(true);
    const server = await db.as("service_role", null, sql);
    expect(server.error).toBeUndefined();
    expect(server.rows[0].n).toBeGreaterThan(0);
  });

  it("are made and checked by the database only", async () => {
    for (const sql of ["select public.new_share_link_code()", "select public.share_link_code_is_free('Unused2345')"]) {
      expect(isPermissionDenied((await db.as("anon", null, sql)).error)).toBe(true);
      expect(isPermissionDenied((await as(U.ownerA, sql)).error)).toBe(true);
    }
  });
});
