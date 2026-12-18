import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RESERVED_WORKSPACE_SLUGS } from "@/lib/workspaces/reserved-slugs";
import { createTestDatabase, type TestDatabase } from "./supabase-test-db";

/** handle_new_user() (20261205120000_clean_signup.sql). If it fails, nobody can sign up. */

let db: TestDatabase;
let n = 0;
beforeAll(async () => {
  db = await createTestDatabase();
  await db.owner(`insert into public.plans (name, slug, features) values ('Super 8', 'starter', '{"team_seats": 1}')`);
}, 120_000);
afterAll(() => db?.close());

async function signUp(meta: unknown) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const json = meta === null ? "null" : `'${JSON.stringify(meta).replace(/'/g, "''")}'::jsonb`;
  await db.owner(`insert into auth.users (id, email, raw_user_meta_data) values ('${id}', '${id}@test', ${json})`);
  const rows = await db.owner(`
    select w.slug, w.brand_name, w.account_type, m.role, s.status, s.trial_ends_at, s.currency, p.full_name, p.platform_role
    from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id and m.user_id = w.owner_id
    join public.subscriptions s on s.workspace_id = w.id
    join public.user_profiles p on p.id = w.owner_id
    where w.owner_id = '${id}'`);
  expect(rows).toHaveLength(1);
  return rows[0];
}

describe("sign-up", () => {
  it.each([
    ["capitals", { full_name: "Aymen Ben" }, "aymen-ben"],
    ["Google's name field", { name: "Jane DOE" }, "jane-doe"],
    ["punctuation", { full_name: "  --O'Neil & Sons!!  " }, "o-neil-sons"],
    ["Arabic", { full_name: "أيمن بن" }, "studio"],
    ["emoji", { full_name: "🎬" }, "studio-1"],
    ["an empty name", { full_name: "  " }, "studio-2"],
    ["no metadata", null, "studio-3"],
    ["a reserved address", { full_name: "Admin" }, "admin-1"],
    ["the same name again", { full_name: "aymen ben" }, "aymen-ben-1"],
    ["a very long name", { full_name: "x".repeat(300) }, "x".repeat(60)],
    ["quotes", { full_name: "a'; drop table x; --" }, "a-drop-table-x"],
  ])("works with %s", async (_label, meta, slug) => {
    expect((await signUp(meta)).slug).toBe(slug);
  });

  it.each(["studio", "bogus"])("ignores account_type %s from the metadata, and a role", async (type) => {
    const row = await signUp({ full_name: `Type ${type}`, account_type: type, platform_role: "admin" });
    expect(row).toMatchObject({ account_type: "individual", role: "owner", platform_role: "user" });
  });

  it("starts on the free plan, active, with no trial", async () => {
    expect(await signUp({ full_name: "Free One" })).toMatchObject({ status: "active", trial_ends_at: null, currency: "USD" });
    const [row] = await db.owner(`
      insert into public.workspaces (owner_id, brand_name, slug) select id, 'D', 'defaults' from auth.users limit 1;
      insert into public.subscriptions (workspace_id, plan_id)
        select w.id, p.id from public.workspaces w, public.plans p where w.slug = 'defaults'
      returning status, trial_ends_at, currency`);
    expect(row).toEqual({ status: "active", trial_ends_at: null, currency: "USD" });
  });
});

describe("reserved addresses", () => {
  it("are the same list as the app's", async () => {
    const rows = await db.owner("select slug from public.reserved_workspace_slugs order by 1");
    expect(rows.map((r) => r.slug)).toEqual([...RESERVED_WORKSPACE_SLUGS].sort());
  });

  it("are refused, whoever asks", async () => {
    const outcome = await db.as("service_role", null, `update public.workspaces set slug = 'Admin' where slug = 'admin-1'`);
    expect(outcome.code).toBe("23514");
  });
});
