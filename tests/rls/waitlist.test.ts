import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, shimForPglite, MIGRATIONS_DIR, type TestDatabase } from "./supabase-test-db";

/** The waitlist's functions and backfills (20261201120000_waitlist_repair.sql). */

const MIGRATION = "20261201120000_waitlist_repair.sql";
const SQL = shimForPglite(readFileSync(join(MIGRATIONS_DIR, MIGRATION), "utf8"));
const USER = "00000000-0000-4000-8000-0000000000a1";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

let db: TestDatabase;
const owner = (sql: string) => db.owner(sql);
const entry = async (email: string) => (await owner(`select * from public.waitlist_entries where email = '${email}'`))[0];
const join_ = async (email: string, code: string | null = null) =>
  (await owner(`select * from public.waitlist_join('${email}', null, null, null, ${code ? `'${code}'` : "null"})`))[0];
const invite = async (email: string, token: string) =>
  (await owner(`select public.waitlist_invite('${(await entry(email)).id}', '${hash(token)}', 7) as ok`))[0].ok;
const claim = async (token: string, email: string) =>
  (await owner(`select public.waitlist_claim('${hash(token)}', '${email}', '${USER}') as ok`))[0].ok;

describe("waitlist functions", () => {
  beforeAll(async () => {
    db = await createTestDatabase();
  }, 120_000);
  afterAll(() => db.close());
  beforeEach(() => owner("delete from public.waitlist_entries"));

  it("adds an address once, whatever its case, and says whether it was new", async () => {
    expect((await join_("Ann@Test.com")).created).toBe(true);
    const again = await join_(" ann@test.COM ");
    expect(again.created).toBe(false);
    expect(again.entry_id).toBe((await entry("ann@test.com")).id);
  });

  it("credits the referrer once per new person", async () => {
    await join_("ann@test.com");
    const code = (await entry("ann@test.com")).referral_code;
    await join_("bob@test.com", code.toLowerCase());
    await join_("bob@test.com", code);
    const ann = await entry("ann@test.com");
    expect([ann.referral_count, ann.priority_score]).toEqual([1, 10]);
    expect((await entry("bob@test.com")).referred_by_id).toBe(ann.id);
  });

  it("doesn't credit aliases of the referrer's own inbox, or a second alias of one friend", async () => {
    await join_("ann.lee@gmail.com");
    const code = (await entry("ann.lee@gmail.com")).referral_code;
    await join_("annlee+1@googlemail.com", code);
    expect((await entry("ann.lee@gmail.com")).referral_count).toBe(0);
    await join_("bob+a@test.com", code);
    await join_("bob+b@test.com", code);
    expect((await entry("ann.lee@gmail.com")).referral_count).toBe(1);
  });

  it("accepts an unknown referral code", async () => {
    expect((await join_("ann@test.com", "NOPE")).created).toBe(true);
  });

  it("invites a pending person once, and stores no token", async () => {
    await join_("ann@test.com");
    expect(await invite("ann@test.com", "one")).toBe(true);
    expect(await invite("ann@test.com", "two")).toBe(false);
    const ann = await entry("ann@test.com");
    expect([ann.status, ann.invite_token_hash, ann.invite_token, ann.invite_count]).toEqual(["invited", hash("one"), null, 1]);
  });

  it("puts a person back in the queue only for the invite that failed", async () => {
    await join_("ann@test.com");
    await invite("ann@test.com", "one");
    const { id } = await entry("ann@test.com");
    expect((await owner(`select public.waitlist_undo_invite('${id}', '${hash("other")}') as ok`))[0].ok).toBe(false);
    expect((await owner(`select public.waitlist_undo_invite('${id}', '${hash("one")}') as ok`))[0].ok).toBe(true);
    expect((await entry("ann@test.com")).status).toBe("pending");
    expect(await claim("one", "ann@test.com")).toBe(false);
  });

  it("claims once, and only for the address invited", async () => {
    await join_("ann@test.com");
    await invite("ann@test.com", "one");
    expect(await claim("one", "eve@test.com")).toBe(false);
    expect(await claim("wrong", "ann@test.com")).toBe(false);
    expect(await claim("one", "ANN@test.com")).toBe(true);
    expect(await claim("one", "ann@test.com")).toBe(false);
    const ann = await entry("ann@test.com");
    expect([ann.status, ann.registered_user_id]).toEqual(["registered", USER]);
    expect(ann.registered_at).not.toBeNull();
  });

  it("refuses an expired invite", async () => {
    await join_("ann@test.com");
    await invite("ann@test.com", "one");
    await owner("update public.waitlist_entries set invite_expires_at = now() - interval '1 second'");
    expect(await claim("one", "ann@test.com")).toBe(false);
  });

  it("marks people who signed up without their link, but never a rejected one", async () => {
    await join_("ann@test.com");
    await join_("no@test.com");
    await owner("update public.waitlist_entries set status = 'rejected' where email = 'no@test.com'");
    const mark = async (email: string) =>
      (await owner(`select public.waitlist_mark_registered('${email}', '${USER}') as ok`))[0].ok;
    expect(await mark("Ann@test.com")).toBe(true);
    expect(await mark("no@test.com")).toBe(false);
  });

  it("counts every row, past the API's row cap", async () => {
    await owner(`insert into public.waitlist_entries (email, referral_code, status)
      select 'p' || i || '@test', 'C' || i, case when i <= 1100 then 'pending' else 'invited' end
      from generate_series(1, 1200) i`);
    const [stats] = await owner("select * from public.admin_waitlist_stats()");
    expect([stats.total, stats.pending, stats.invited, stats.registered].map(Number)).toEqual([1200, 1100, 100, 0]);
  });

  it("refuses unknown statuses", async () => {
    await join_("ann@test.com");
    await expect(owner("update public.waitlist_entries set status = 'vip'")).rejects.toThrow(/status_check/);
  });

  it("gives the functions to the server only", async () => {
    const calls = [
      "select * from public.waitlist_join('x@test.com')",
      `select public.waitlist_invite('${USER}', 'h')`,
      `select public.waitlist_undo_invite('${USER}', 'h')`,
      `select public.waitlist_claim('h', 'x@test.com', '${USER}')`,
      `select public.waitlist_mark_registered('x@test.com', '${USER}')`,
      "select * from public.admin_waitlist_stats()",
    ];
    for (const sql of calls) {
      expect((await db.as("anon", null, sql)).error, sql).toMatch(/permission denied/i);
      expect((await db.as("authenticated", USER, sql)).error, sql).toMatch(/permission denied/i);
      expect((await db.as("service_role", null, sql)).error, sql).toBeUndefined();
    }
  });
});

describe.each(["baseline", "already has the columns"])("migrating rows already there: %s", (shape) => {
  let old: TestDatabase;

  beforeAll(async () => {
    old = await createTestDatabase({ skip: ["20261201", "20261220"] });
    if (shape !== "baseline") {
      await old.owner(`alter table public.waitlist_entries
        add column registered_at timestamptz, add column updated_at timestamptz default now(), drop column joined_at`);
    }
    await old.owner(`
      insert into public.waitlist_entries (email, referral_code, status, invite_token, invited_at) values
        ('waiting@test', 'R1', 'pending', null, null),
        ('invited@test', 'R2', 'invited', 'old-token', now() - interval '30 days'),
        ('Has.Account@test', 'R3', 'pending', null, null),
        ('unconfirmed@test', 'R4', 'pending', null, null),
        ('rejected@test', 'R5', 'rejected', null, null);
      set session_replication_role = replica;
      insert into auth.users (id, email, email_confirmed_at) values
        ('${USER}', 'has.account@test', now()),
        ('00000000-0000-4000-8000-0000000000a2', 'unconfirmed@test', null),
        ('00000000-0000-4000-8000-0000000000a3', 'rejected@test', now());
      set session_replication_role = origin;`);
    await old.owner(SQL);
    await old.owner("update public.waitlist_entries set invite_expires_at = invite_expires_at - interval '2 days'");
    await old.owner(SQL); // safe to re-run
  }, 120_000);
  afterAll(() => old.close());

  it("keeps a link already emailed working, without storing it, and a re-run doesn't extend it", async () => {
    const [row] = await old.owner(`select *, invite_expires_at < now() + interval '6 days' as not_extended
      from public.waitlist_entries where email = 'invited@test'`);
    expect([row.invite_token, row.invite_token_hash, row.not_extended]).toEqual([null, hash("old-token"), true]);
    const [res] = await old.owner(`select public.waitlist_claim('${hash("old-token")}', 'invited@test', '${USER}') as ok`);
    expect(res.ok).toBe(true);
  });

  it("marks only people with a confirmed account as registered", async () => {
    const rows = await old.owner("select email, status from public.waitlist_entries where email <> 'invited@test'");
    expect(Object.fromEntries(rows.map((r) => [r.email, r.status]))).toEqual({
      "waiting@test": "pending",
      "Has.Account@test": "registered",
      "unconfirmed@test": "pending",
      "rejected@test": "rejected",
    });
  });
});

describe("the sign-up hook", () => {
  let gate: TestDatabase;
  const hook = async (email: string) =>
    (await gate.owner(`select public.waitlist_before_user_created('{"user":{"email":"${email}"}}'::jsonb) as r`))[0].r;
  const setSwitch = (on: boolean) =>
    gate.owner(`insert into public.site_settings (key, value) values ('waitlist', '{"enabled": ${on}}')
      on conflict (key) do update set value = excluded.value`);

  beforeAll(async () => {
    gate = await createTestDatabase();
    await gate.owner(`insert into public.waitlist_entries (email, referral_code, status, invite_expires_at) values
      ('invited@test', 'A', 'invited', now() + interval '1 day'),
      ('expired@test', 'B', 'invited', now() - interval '1 day'),
      ('waiting@test', 'C', 'pending', null)`);
    await gate.owner(`set session_replication_role = replica;
      insert into public.workspace_invitations (workspace_id, inviter_id, email, expires_at, status) values
        ('${USER}', '${USER}', 'Member@test', now() + interval '1 day', 'pending'),
        ('${USER}', '${USER}', 'late@test', now() - interval '1 day', 'pending');
      set session_replication_role = origin`);
  }, 120_000);
  afterAll(() => gate.close());

  it("lets everyone through while the switch is off or was never saved", async () => {
    expect(await hook("anyone@test")).toEqual({});
    await setSwitch(false);
    expect(await hook("anyone@test")).toEqual({});
  });

  it("needs an invite, a workspace invitation or an admin while it's on", async () => {
    await setSwitch(true);
    for (const email of ["Invited@test", "member@test"]) expect(await hook(email), email).toEqual({});
    for (const email of ["expired@test", "waiting@test", "late@test", "anyone@test"])
      expect((await hook(email)).error.http_code, email).toBe(403);
    expect((await gate.owner("select public.waitlist_before_user_created('{}') as r"))[0].r.error.http_code).toBe(403);
    await gate.owner("select public.waitlist_allow_signup('Client@test')");
    expect(await hook("client@test")).toEqual({});
    await gate.owner("update public.waitlist_signup_allowances set expires_at = now() - interval '1 second'");
    expect((await hook("client@test")).error).toBeDefined();
  });

  it("fails open, and only Supabase Auth may call it", async () => {
    await gate.owner("alter table public.waitlist_entries rename to hidden");
    expect(await hook("anyone@test")).toEqual({});
    await gate.owner("alter table public.hidden rename to waitlist_entries");
    const call = "select public.waitlist_before_user_created('{}')";
    for (const role of ["anon", "authenticated", "service_role"] as const)
      expect((await gate.as(role, USER, call)).error).toMatch(/permission denied/i);
    await gate.owner(`set role supabase_auth_admin; ${call}; reset role`);
  });
});

describe("emails and the admin console", () => {
  let c: TestDatabase;
  const val = async (expr: string) => (await c.owner(`select ${expr} as v`))[0].v;
  const add = async (email: string) =>
    (await c.owner(`select entry_id from public.waitlist_join('${email}')`))[0].entry_id as string;
  const row = async (id: string) => (await c.owner(`select * from public.waitlist_entries where id = '${id}'`))[0];
  const due = () => c.owner("select * from public.waitlist_claim_due_messages(100)");
  const later = () => c.owner("update public.waitlist_messages set next_attempt_at = now() - interval '1 second'");
  const messages = () => c.owner("select * from public.waitlist_messages order by created_at");

  beforeAll(async () => {
    c = await createTestDatabase();
  }, 120_000);
  afterAll(() => c.close());
  beforeEach(() => c.owner("delete from public.waitlist_entries; delete from public.waitlist_broadcasts"));

  it("queues one confirmation a day, and none for unknown or rejected people", async () => {
    const id = await add("a@test");
    expect(await val("public.waitlist_queue_confirmation('A@test', true)")).toBe(true);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(false);
    expect((await row(id)).consent_at).not.toBeNull();
    expect(await val("public.waitlist_queue_confirmation('x@test')")).toBe(false);
    const no = await add("no@test");
    await val(`public.admin_waitlist_set_status(array['${no}']::uuid[], 'reject')`);
    expect(await val("public.waitlist_queue_confirmation('no@test')")).toBe(false);
  });

  it("invites by id or from the front of the queue, once", async () => {
    const [a, b, d] = [await add("a@test"), await add("b@test"), await add("d@test")];
    await c.owner(`update public.waitlist_entries set priority_score = 50 where id = '${d}'`);
    expect(await val("public.waitlist_queue_invites(null, 1)")).toBe(1);
    expect((await row(d)).status).toBe("invited");
    expect(await val(`public.waitlist_queue_invites(array['${a}','${a}','${d}']::uuid[])`)).toBe(1);
    expect(await val("public.waitlist_queue_invites(null, 5, 'Studio')")).toBe(0);
    expect((await row(b)).status).toBe("pending");
  });

  it("hands a message over once, retries failures, and gives up after five", async () => {
    await add("a@test");
    await val("public.waitlist_queue_confirmation('a@test')");
    for (let attempt = 1; attempt <= 5; attempt++) {
      const [m] = await due();
      expect([m.attempts, Number(m.queue_position)]).toEqual([attempt, 1]);
      expect(await due()).toHaveLength(0);
      // A report from another attempt changes nothing.
      await c.owner(`select public.waitlist_finish_message('${m.message_id}', ${attempt - 1}, true)`);
      await c.owner(`select public.waitlist_finish_message('${m.message_id}', ${attempt}, false, 'Down')`);
      expect(await due()).toHaveLength(0);
      await later();
    }
    expect((await messages())[0]).toMatchObject({ state: "failed", last_error: "Down" });
    expect(await val("public.admin_waitlist_retry_failed()")).toBe(1);
    const [again] = await due();
    await c.owner(`select public.waitlist_finish_message('${again.message_id}', ${again.attempts}, true)`);
    expect((await messages())[0].state).toBe("sent");
  });

  it("hands an interrupted message over again", async () => {
    await add("a@test");
    await val("public.waitlist_queue_confirmation('a@test')");
    await due();
    await later();
    expect(await due()).toHaveLength(1);
  });

  it("opens an invite with its own link or its reminder's, and drops both on a resend or revoke", async () => {
    const id = await add("a@test");
    await val("public.waitlist_queue_invites(null, 1)");
    expect(await val(`public.waitlist_set_link('${id}', 'h1', 3)`)).not.toBeNull();
    expect(await val("public.waitlist_queue_reminders(1)")).toBe(0);
    expect(await val("public.waitlist_queue_reminders(4)")).toBe(1);
    expect(await val("public.waitlist_queue_reminders(4)")).toBe(0);
    const before = (await row(id)).invite_expires_at;
    await val(`public.waitlist_set_link('${id}', 'h2', 3, true)`);
    expect((await row(id)).invite_expires_at).toEqual(before);
    expect([(await row(id)).invite_token_hash, (await row(id)).reminder_token_hash]).toEqual(["h1", "h2"]);

    expect(await val(`public.waitlist_queue_resend('${id}')`)).toBe(true);
    await val(`public.waitlist_set_link('${id}', 'h3', 3)`);
    expect(await val(`public.waitlist_claim('h1', 'a@test', '${USER}')`)).toBe(false);
    expect(await val(`public.waitlist_claim('h2', 'a@test', '${USER}')`)).toBe(false);
    await val(`public.waitlist_set_link('${id}', 'h4', 3, true)`);
    expect(await val(`public.waitlist_claim('h4', 'a@test', '${USER}')`)).toBe(true);
    expect(await val(`public.waitlist_queue_resend('${id}')`)).toBe(false);
  });

  it("cancels queued invites of people revoked or rejected, and restores them to the queue", async () => {
    const id = await add("a@test");
    const set = (action: string) => val(`public.admin_waitlist_set_status(array['${id}']::uuid[], '${action}')`);
    expect(await set("restore")).toBe(0);
    await val("public.waitlist_queue_invites(null, 1)");
    expect(await set("revoke")).toBe(1);
    expect(await due()).toHaveLength(0);
    // Invited again: a new email, not the cancelled one.
    expect(await val("public.waitlist_queue_invites(null, 1)")).toBe(1);
    expect(await due()).toHaveLength(1);
    expect(await set("reject")).toBe(1);
    expect(await val(`public.waitlist_set_link('${id}', 'h', 3)`)).toBeNull();
    expect(await set("restore")).toBe(1);
    expect((await row(id)).status).toBe("pending");
  });

  it("unsubscribing stops reminders and broadcasts, not confirmations or invites", async () => {
    const id = await add("a@test");
    const token = (await row(id)).unsubscribe_token;
    const b = (await c.owner(`insert into public.waitlist_broadcasts (subject, body, audience_status, tested_at)
      values ('S', 'B', 'all', now()) returning id`))[0].id;
    expect(await val(`public.admin_waitlist_start_broadcast('${b}', 1)`)).toBe(1);
    expect(await val(`public.waitlist_unsubscribe('${token}')`)).toBe(true);
    expect(await val(`public.waitlist_unsubscribe(gen_random_uuid())`)).toBe(false);
    await val("public.waitlist_queue_confirmation('a@test')");
    await val("public.waitlist_queue_invites(null, 1)");
    expect((await due()).map((m) => m.kind).sort()).toEqual(["confirmation", "invite"]);
    expect(Number(await val("public.admin_waitlist_audience('all', null)"))).toBe(0);
  });

  it("starts only a tested draft whose audience is the size typed, and can be cancelled", async () => {
    await add("a@test");
    await add("b@test");
    const b = (await c.owner(`insert into public.waitlist_broadcasts (subject, body, audience_status)
      values ('S', 'B', 'pending') returning id`))[0].id;
    const start = (n: number) => val(`public.admin_waitlist_start_broadcast('${b}', ${n})`);
    expect(await start(2)).toBe(-2);
    await c.owner("update public.waitlist_broadcasts set tested_at = now()");
    expect(await start(1)).toBe(-1);
    expect(await start(2)).toBe(2);
    expect(await start(2)).toBe(-2);
    const [first] = await c.owner("select * from public.waitlist_claim_due_messages(1)");
    expect(first).toMatchObject({ kind: "broadcast", subject: "S", body: "B" });
    expect(await val(`public.admin_waitlist_cancel_broadcast('${b}')`)).toBe(1);
    expect(await val(`public.admin_waitlist_cancel_broadcast('${b}')`)).toBe(-1);
    const [listed] = await c.owner("select * from public.admin_list_waitlist_broadcasts()");
    expect([listed.state, Number(listed.queued), Number(listed.cancelled)]).toEqual(["cancelled", 1, 1]);
  });

  it("lists with search, filters, queue order and the latest email", async () => {
    const [a, b] = [await add("ann@test"), await add("bob@test")];
    await c.owner(`update public.waitlist_entries set priority_score = 5 where id = '${b}'`);
    await val("public.waitlist_queue_confirmation('ann@test')");
    const list = (args: string) => c.owner(`select * from public.admin_list_waitlist(${args})`);
    expect((await list("")).map((r) => [r.email, Number(r.queue_position)])).toEqual([["bob@test", 1], ["ann@test", 2]]);
    expect((await list("p_search => 'ANN'")).map((r) => [r.id, r.email_kind, r.email_state])).toEqual([[a, "confirmation", "queued"]]);
    // Not a pattern: a search for % matches a literal %.
    expect(await list("p_search => '%'")).toHaveLength(0);
    expect(await list("p_email_state => 'queued'")).toHaveLength(1);
    await val("public.waitlist_queue_invites(null, 1)");
    await val(`public.waitlist_set_link('${b}', 'h', 1)`);
    await c.owner("update public.waitlist_entries set invite_expires_at = now() - interval '1 hour' where status = 'invited'");
    expect((await list("p_status => 'expired'")).map((r) => r.email)).toEqual(["bob@test"]);
    const [page] = await list("p_limit => 1, p_offset => 1");
    expect(Number(page.total_count)).toBe(2);
  });

  it("cancels queued invites when a manual link is issued, and restores previous links on send failure", async () => {
    const id = await add("a@test");
    await val("public.waitlist_queue_invites(null, 1)");
    // Issuing a manual link cancels the queued invite so cron cannot overwrite it later.
    expect(await val(`public.waitlist_set_link('${id}', 'manual-hash', 7, false)`)).not.toBeNull();
    expect(await due()).toHaveLength(0);
    expect((await messages())[0].state).toBe("cancelled");

    // Replace + restore preserves the previous working link when a resend fails.
    await val(`public.waitlist_set_link('${id}', 'rem-hash', 7, true)`);
    const beforeExpires = (await row(id)).invite_expires_at;
    const [snap] = await c.owner(`select * from public.waitlist_replace_link('${id}', 'resend-hash', 14, false)`);
    expect([snap.prev_invite_token_hash, snap.prev_reminder_token_hash]).toEqual(["manual-hash", "rem-hash"]);
    expect((await row(id)).invite_token_hash).toBe("resend-hash");
    expect((await row(id)).reminder_token_hash).toBeNull();

    // Wrong expected hash does not clobber; matching hash restores both links and expiry.
    expect(
      await val(
        `public.waitlist_restore_link('${id}', 'wrong-hash', false, '${snap.prev_invite_token_hash}', '${snap.prev_reminder_token_hash}', '${new Date(snap.prev_invite_expires_at).toISOString()}')`
      )
    ).toBe(false);
    expect(
      await val(
        `public.waitlist_restore_link('${id}', 'resend-hash', false, '${snap.prev_invite_token_hash}', '${snap.prev_reminder_token_hash}', '${new Date(snap.prev_invite_expires_at).toISOString()}')`
      )
    ).toBe(true);
    const restored = await row(id);
    expect([restored.invite_token_hash, restored.reminder_token_hash]).toEqual(["manual-hash", "rem-hash"]);
    expect(restored.invite_expires_at).toEqual(beforeExpires);
  });

  it("releases untried messages without burning retry attempts", async () => {
    await add("a@test");
    await val("public.waitlist_queue_confirmation('a@test')");
    const [claimed] = await due();
    expect(claimed.attempts).toBe(1);
    await c.owner(`select public.waitlist_release_message('${claimed.message_id}', ${claimed.attempts}, 5)`);
    const [released] = await messages();
    expect([released.state, released.attempts]).toEqual(["queued", 0]);
    await later();
    const [reclaimed] = await due();
    expect(reclaimed.attempts).toBe(1);
  });

  it("gives none of it to signed-in users or the public key", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of [
        "select * from public.waitlist_messages",
        "select * from public.waitlist_broadcasts",
        "select * from public.waitlist_signup_allowances",
        "select * from public.admin_list_waitlist()",
        "select * from public.waitlist_claim_due_messages()",
        "select public.waitlist_unsubscribe(gen_random_uuid())",
        "select public.admin_waitlist_retry_failed()",
        "select public.waitlist_allow_signup('a@test')",
        `select * from public.waitlist_replace_link('${USER}', 'h', 7, false)`,
        `select public.waitlist_restore_link('${USER}', 'h', false, null, null, null)`,
        `select public.waitlist_release_message('${USER}', 1, 5)`,
      ])
        expect((await c.as(role, USER, sql)).error, sql).toMatch(/permission denied/i);
    }
  });

  it("re-runs all four waitlist migrations in order", async () => {
    for (const file of [
      MIGRATION,
      "20261201130000_waitlist_signup_gate.sql",
      "20261201140000_waitlist_console.sql",
      "20261220120000_waitlist_hardening.sql",
    ])
      await c.owner(shimForPglite(readFileSync(join(MIGRATIONS_DIR, file), "utf8")));
    expect((await c.owner("select * from public.admin_waitlist_stats()"))[0]).toHaveProperty("failed_emails");
  });
});
