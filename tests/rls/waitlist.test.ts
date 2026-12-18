import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, shimForPglite, MIGRATIONS_DIR, type TestDatabase } from "./supabase-test-db";

/**
 * The waitlist's functions and backfills (20261201120000_waitlist_repair.sql), and double opt-in
 * with the rest of its hardening (20261221120000_waitlist_opt_in_hardening.sql).
 */

const MIGRATION = "20261201120000_waitlist_repair.sql";
const OPT_IN_MIGRATION = "20261221120000_waitlist_opt_in_hardening.sql";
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
const setSetting = (json: string) =>
  owner(`insert into public.site_settings (key, value) values ('waitlist', '${json}')
    on conflict (key) do update set value = excluded.value`);
/** The emailed link: stores its hash, then opens it. */
const confirm = async (email: string, token = `confirm-${email}`) => {
  const { id } = await entry(email);
  await owner(`select public.waitlist_set_confirm_token('${id}', '${hash(token)}')`);
  return (await owner(`select * from public.waitlist_confirm('${hash(token)}')`))[0];
};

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

  it("credits the referrer only when the referred address is confirmed, and once", async () => {
    await join_("ann@test.com");
    const code = (await entry("ann@test.com")).referral_code;
    await join_("bob@test.com", code.toLowerCase());
    await join_("bob@test.com", code);
    const bob = await entry("bob@test.com");
    expect([bob.consent_at, bob.confirmed_at, bob.referral_credited_at]).toEqual([null, null, null]);
    const unconfirmed = await entry("ann@test.com");
    expect([unconfirmed.referral_count, unconfirmed.priority_score]).toEqual([0, 0]);

    expect((await confirm("bob@test.com")).already_confirmed).toBe(false);
    expect((await confirm("bob@test.com")).already_confirmed).toBe(true);
    const ann = await entry("ann@test.com");
    expect([ann.referral_count, ann.priority_score]).toEqual([1, 10]);
    const after = await entry("bob@test.com");
    expect(after.referred_by_id).toBe(ann.id);
    expect([after.confirmed_at, after.consent_at, after.referral_credited_at].some((value) => value === null)).toBe(false);
  });

  it("returns the place and referral code on confirming, and nothing for an unknown or old token", async () => {
    await join_("ann@test.com");
    await join_("bob@test.com");
    const ann = await confirm("ann@test.com");
    expect([Number(ann.position), ann.referral_code]).toEqual([1, (await entry("ann@test.com")).referral_code]);
    expect(Number((await confirm("bob@test.com")).position)).toBe(2);
    expect(await owner(`select * from public.waitlist_confirm('${hash("nope")}')`)).toHaveLength(0);
    // A newer link replaces the old one while nothing is confirmed.
    await join_("eve@test.com");
    const { id } = await entry("eve@test.com");
    await owner(`select public.waitlist_set_confirm_token('${id}', '${hash("old")}')`);
    await owner(`select public.waitlist_set_confirm_token('${id}', '${hash("new")}')`);
    expect(await owner(`select * from public.waitlist_confirm('${hash("old")}')`)).toHaveLength(0);
    expect(await owner(`select * from public.waitlist_confirm('${hash("new")}')`)).toHaveLength(1);
    // Once confirmed, no new link is stored.
    expect((await owner(`select public.waitlist_set_confirm_token('${id}', '${hash("later")}') as ok`))[0].ok).toBe(false);
  });

  it("doesn't confirm a rejected person", async () => {
    await join_("ann@test.com");
    await owner("update public.waitlist_entries set status = 'rejected'");
    expect(await confirm("ann@test.com")).toBeUndefined();
  });

  it("stops crediting a referrer at the cap in the saved settings (25 when there are none)", async () => {
    await owner("delete from public.site_settings where key = 'waitlist'");
    await join_("ann@test.com");
    const code = (await entry("ann@test.com")).referral_code;
    await owner("update public.waitlist_entries set referral_count = 24 where email = 'ann@test.com'");
    for (const friend of ["a1@test.com", "a2@test.com"]) {
      await join_(friend, code);
      await confirm(friend);
    }
    expect((await entry("ann@test.com")).referral_count).toBe(25);
    expect((await entry("a2@test.com")).referral_credited_at).toBeNull();
    // The cap is a setting.
    await setSetting('{"referralCap": 26}');
    await join_("a3@test.com", code);
    await confirm("a3@test.com");
    expect((await entry("ann@test.com")).referral_count).toBe(26);
    await owner("delete from public.site_settings where key = 'waitlist'");
  });

  it("takes the referral points back when the referred person is rejected or deleted", async () => {
    await join_("ann@test.com");
    const code = (await entry("ann@test.com")).referral_code;
    for (const friend of ["b@test.com", "c@test.com", "d@test.com"]) {
      await join_(friend, code);
      await confirm(friend);
    }
    expect([(await entry("ann@test.com")).referral_count, (await entry("ann@test.com")).priority_score]).toEqual([3, 30]);
    const b = (await entry("b@test.com")).id;
    await owner(`select public.admin_waitlist_set_status(array['${b}']::uuid[], 'reject')`);
    expect([(await entry("ann@test.com")).referral_count, (await entry("ann@test.com")).priority_score]).toEqual([2, 20]);
    expect((await entry("b@test.com")).referral_credited_at).toBeNull();
    // Rejecting again, or restoring, takes and gives nothing.
    await owner(`select public.admin_waitlist_set_status(array['${b}']::uuid[], 'restore')`);
    await owner("update public.waitlist_entries set status = 'rejected' where email = 'b@test.com'");
    expect((await entry("ann@test.com")).referral_count).toBe(2);
    await owner("delete from public.waitlist_entries where email = 'c@test.com'");
    expect([(await entry("ann@test.com")).referral_count, (await entry("ann@test.com")).priority_score]).toEqual([1, 10]);
    // Someone who earned nothing takes nothing.
    await join_("e@test.com", code);
    await owner("delete from public.waitlist_entries where email = 'e@test.com'");
    expect((await entry("ann@test.com")).referral_count).toBe(1);
  });

  it("doesn't credit aliases of the referrer's own inbox, or a second alias of one friend", async () => {
    await join_("ann.lee@gmail.com");
    const code = (await entry("ann.lee@gmail.com")).referral_code;
    await join_("annlee+1@googlemail.com", code);
    await join_("bob+a@test.com", code);
    await join_("bob+b@test.com", code);
    await confirm("annlee+1@googlemail.com");
    await confirm("bob+a@test.com");
    await confirm("bob+b@test.com");
    expect((await entry("ann.lee@gmail.com")).referral_count).toBe(1);
  });

  it("refuses new people above the hourly cap, but not an address already there", async () => {
    await join_("ann@test.com");
    await setSetting('{"joinsPerHourCap": 10}');
    await owner(`insert into public.waitlist_entries (email, referral_code)
      select 'f' || i || '@test', 'F' || i from generate_series(1, 9) i`);
    await expect(join_("late@test.com")).rejects.toThrow(/waitlist_busy/);
    expect((await join_("ann@test.com")).created).toBe(false);
    await owner("update public.waitlist_entries set created_at = now() - interval '2 hours'");
    expect((await join_("late@test.com")).created).toBe(true);
    await owner("delete from public.site_settings where key = 'waitlist'");
  });

  it("gives a rejected referrer nothing", async () => {
    await join_("ann@test.com");
    const code = (await entry("ann@test.com")).referral_code;
    await join_("bob@test.com", code);
    await owner("update public.waitlist_entries set status = 'rejected' where email = 'ann@test.com'");
    await confirm("bob@test.com");
    const ann = await entry("ann@test.com");
    expect([ann.referral_count, (await entry("bob@test.com")).referral_credited_at]).toEqual([0, null]);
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
    old = await createTestDatabase({ skip: ["20261201", "20261220", "20261221"] });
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

const WS_PAID = "00000000-0000-4000-8000-0000000000b1";
const WS_CANCELED = "00000000-0000-4000-8000-0000000000b2";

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
        ('${WS_PAID}', '${USER}', 'Member@test', now() + interval '1 day', 'pending'),
        ('${WS_PAID}', '${USER}', 'late@test', now() - interval '1 day', 'pending'),
        ('${WS_CANCELED}', '${USER}', 'dormant@test', now() + interval '1 day', 'pending'),
        ('${USER}', '${USER}', 'nosub@test', now() + interval '1 day', 'pending');
      insert into public.subscriptions (workspace_id, plan_id, status) values
        ('${WS_PAID}', '${USER}', 'active'),
        ('${WS_CANCELED}', '${USER}', 'canceled');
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
    for (const email of ["expired@test", "waiting@test", "late@test", "anyone@test", "dormant@test", "nosub@test"])
      expect((await hook(email)).error.http_code, email).toBe(403);
    expect((await gate.owner("select public.waitlist_before_user_created('{}') as r"))[0].r.error.http_code).toBe(403);
    await gate.owner("select public.waitlist_allow_signup('Client@test')");
    expect(await hook("client@test")).toEqual({});
    await gate.owner("update public.waitlist_signup_allowances set expires_at = now() - interval '1 second'");
    expect((await hook("client@test")).error).toBeDefined();
  });

  it("refuses an address that was never confirmed, however it joined", async () => {
    await setSwitch(true);
    expect((await hook("waiting@test")).error.http_code).toBe(403);
    expect((await hook("Waiting@test ")).error.http_code).toBe(403);
  });

  it("fails closed, and only Supabase Auth may call it", async () => {
    await setSwitch(true);
    await gate.owner("alter table public.waitlist_entries rename to hidden");
    expect((await hook("invited@test")).error.http_code).toBe(403);
    await gate.owner("alter table public.hidden rename to waitlist_entries");
    expect(await hook("invited@test")).toEqual({});
    const call = "select public.waitlist_before_user_created('{}')";
    for (const role of ["anon", "authenticated", "service_role"] as const)
      expect((await gate.as(role, USER, call)).error).toMatch(/permission denied/i);
    await gate.owner(`set role supabase_auth_admin; ${call}; reset role`);
  });
});

describe("emails and the admin console", () => {
  let c: TestDatabase;
  const val = async (expr: string) => (await c.owner(`select ${expr} as v`))[0].v;
  /** Someone who joined and clicked the confirmation link (cohort invites and broadcasts only reach them). */
  const add = async (email: string) => {
    const id = await addUnconfirmed(email);
    await c.owner(`update public.waitlist_entries set confirmed_at = now(), consent_at = now() where id = '${id}'`);
    return id;
  };
  const addUnconfirmed = async (email: string) =>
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

  it("queues one confirmation a day, and none for unknown, rejected or registered people", async () => {
    const id = await addUnconfirmed("a@test");
    expect(await val("public.waitlist_queue_confirmation('A@test', true)")).toBe(true);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(false);
    // Asking for the email never gives consent: only the link does.
    expect((await row(id)).consent_at).toBeNull();
    expect(await val("public.waitlist_queue_confirmation('x@test')")).toBe(false);
    const no = await add("no@test");
    await val(`public.admin_waitlist_set_status(array['${no}']::uuid[], 'reject')`);
    expect(await val("public.waitlist_queue_confirmation('no@test')")).toBe(false);
    const done = await add("done@test");
    await c.owner(`update public.waitlist_entries set status = 'registered' where id = '${done}'`);
    expect(await val("public.waitlist_queue_confirmation('done@test')")).toBe(false);
  });

  it("sends at most five confirmation emails in 30 days, and none to someone who unsubscribed", async () => {
    const id = await add("a@test");
    await c.owner(`insert into public.waitlist_messages (entry_id, kind, round, state, created_at)
      select '${id}', 'confirmation', 'old' || i, 'sent', now() - make_interval(days => i * 5) from generate_series(1, 4) i`);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(true);
    await c.owner(`update public.waitlist_messages set state = 'sent' where entry_id = '${id}'`);
    await c.owner(`insert into public.waitlist_messages (entry_id, kind, round, state, created_at)
      values ('${id}', 'confirmation', 'tomorrow', 'sent', now())`);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(false);
    await c.owner(`update public.waitlist_messages set round = gen_random_uuid()::text, created_at = now() - interval '40 days'
      where entry_id = '${id}'`);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(true);
    await c.owner("delete from public.waitlist_messages");
    await c.owner(`update public.waitlist_entries set unsubscribed_at = now() where id = '${id}'`);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(false);
  });

  it("hands the outbox whether the person confirmed, and drops queued mail an unsubscribe made unwanted", async () => {
    const id = await addUnconfirmed("a@test");
    await val("public.waitlist_queue_confirmation('a@test')");
    expect((await due())[0]).toMatchObject({ kind: "confirmation", confirmed_at: null });
    await c.owner("delete from public.waitlist_messages");
    await val("public.waitlist_queue_confirmation('a@test')");
    await c.owner(`update public.waitlist_entries set unsubscribed_at = now() where id = '${id}'`);
    expect(await due()).toHaveLength(0);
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

  it("invites unconfirmed people only when an admin picks them by id, never as part of a cohort", async () => {
    const waiting = await addUnconfirmed("w@test");
    expect(await val("public.waitlist_queue_invites(null, 5)")).toBe(0);
    expect(await val(`public.waitlist_queue_invites(array['${waiting}']::uuid[])`)).toBe(1);
  });

  it("sends reminders only to confirmed people", async () => {
    const [yes, no] = [await add("yes@test"), await addUnconfirmed("no@test")];
    await val(`public.waitlist_queue_invites(array['${yes}','${no}']::uuid[])`);
    await val(`public.waitlist_set_link('${yes}', 'h1', 3)`);
    await val(`public.waitlist_set_link('${no}', 'h2', 3)`);
    expect(await val("public.waitlist_queue_reminders(4)")).toBe(1);
  });

  it("sends a broadcast only to confirmed, subscribed people", async () => {
    await add("yes@test");
    await addUnconfirmed("no@test");
    const b = (await c.owner(`insert into public.waitlist_broadcasts (subject, body, audience_status, tested_at)
      values ('S', 'B', 'all', now()) returning id`))[0].id;
    expect(Number(await val("public.admin_waitlist_audience('all', null)"))).toBe(1);
    expect(await val(`public.admin_waitlist_start_broadcast('${b}', 2)`)).toBe(-1);
    expect(await val(`public.admin_waitlist_start_broadcast('${b}', 1)`)).toBe(1);
    expect((await due()).map((m) => m.email)).toEqual(["yes@test"]);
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

  it("unsubscribing stops status emails, reminders and broadcasts, not invites", async () => {
    const id = await add("a@test");
    const token = (await row(id)).unsubscribe_token;
    const b = (await c.owner(`insert into public.waitlist_broadcasts (subject, body, audience_status, tested_at)
      values ('S', 'B', 'all', now()) returning id`))[0].id;
    expect(await val(`public.admin_waitlist_start_broadcast('${b}', 1)`)).toBe(1);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(true);
    expect(await val(`public.waitlist_unsubscribe('${token}')`)).toBe(true);
    expect(await val(`public.waitlist_unsubscribe(gen_random_uuid())`)).toBe(false);
    expect(await val("public.waitlist_queue_confirmation('a@test')")).toBe(false);
    await val("public.waitlist_queue_invites(null, 1)");
    expect((await due()).map((m) => m.kind)).toEqual(["invite"]);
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
    // A platform admin is no exception: the admin panel reads through the server.
    await c.owner(`set session_replication_role = replica;
      insert into public.user_profiles (id, platform_role) values ('${USER}', 'admin') on conflict (id) do update set platform_role = 'admin';
      set session_replication_role = origin`);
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
        `select public.waitlist_set_confirm_token('${USER}', 'h')`,
        "select * from public.waitlist_confirm('h')",
        "select * from public.waitlist_purge()",
        "select public.waitlist_queue_confirmation('a@test')",
        "select public.waitlist_setting_int('referralCap', 25)",
        "select * from public.waitlist_join('x@test.com')",
        "select * from public.waitlist_entries",
        "select unsubscribe_token from public.waitlist_entries",
      ])
        expect((await c.as(role, USER, sql)).error, sql).toMatch(/permission denied/i);
    }
  });

  it("retains data for as long as it's needed, and no longer", async () => {
    const old = await addUnconfirmed("old@test");
    const recent = await addUnconfirmed("recent@test");
    const kept = await add("kept@test");
    await c.owner(`update public.waitlist_entries set created_at = now() - interval '31 days' where id = '${old}'`);
    await c.owner(`update public.waitlist_entries
      set created_at = now() - interval '100 days', ip_address = '203.0.113.7', user_agent = 'UA' where id = '${kept}'`);
    await c.owner(`insert into public.waitlist_messages (entry_id, kind, round, state, created_at) values
      ('${kept}', 'confirmation', 'a', 'sent', now() - interval '91 days'),
      ('${kept}', 'confirmation', 'b', 'cancelled', now() - interval '91 days'),
      ('${kept}', 'confirmation', 'c', 'failed', now() - interval '91 days'),
      ('${kept}', 'confirmation', 'd', 'sent', now() - interval '1 day')`);
    const [purged] = await c.owner("select * from public.waitlist_purge()");
    expect([purged.entries_deleted, purged.pii_cleared, purged.messages_deleted]).toEqual([1, 1, 2]);
    expect((await c.owner(`select id from public.waitlist_entries where id in ('${old}', '${recent}', '${kept}')`)).map((r) => r.id).sort())
      .toEqual([recent, kept].sort());
    expect(await row(kept)).toMatchObject({ ip_address: null, user_agent: null });
    expect((await messages()).map((m) => m.round).sort()).toEqual(["c", "d"]);
  });

  it("refuses values that don't fit the columns, and never leaves email_key empty", async () => {
    const insert = (cols: string, vals: string) => c.owner(`insert into public.waitlist_entries (${cols}) values (${vals})`);
    await expect(insert("email, referral_code", "'Mixed@Case.com', 'X1'")).rejects.toThrow(/email_normalized_check/);
    await expect(insert("email, referral_code", `'${"a".repeat(249)}@t.com', 'X2'`)).rejects.toThrow(/email_length_check/);
    await expect(insert("email, referral_code, name", `'n@t.com', 'X3', '${"n".repeat(101)}'`)).rejects.toThrow(/name_length_check/);
    await expect(insert("email, referral_code, role", "'r@t.com', 'X4', 'Hacker'")).rejects.toThrow(/role_check/);
    await expect(insert("email, referral_code, admin_note", `'m@t.com', 'X5', '${"m".repeat(1001)}'`)).rejects.toThrow(/admin_note_length_check/);
    await insert("email, referral_code", "'ok@t.com', 'X6'");
    expect((await c.owner("select email_key from public.waitlist_entries where email = 'ok@t.com'"))[0].email_key).toBe("ok@t.com");
    await expect(c.owner("update public.waitlist_entries set email_key = null")).rejects.toThrow();
    await expect(
      c.owner(`insert into public.waitlist_broadcasts (subject, body, audience_status) values ('${"s".repeat(151)}', 'body', 'all')`)
    ).rejects.toThrow(/subject_length_check/);
    expect(
      (await c.owner("select convalidated from pg_constraint where conname = 'waitlist_entries_status_check'"))[0].convalidated
    ).toBe(true);
  });
});

describe("double opt-in on a list that already has people", () => {
  let before: TestDatabase;
  const file = (name: string) => shimForPglite(readFileSync(join(MIGRATIONS_DIR, name), "utf8"));

  beforeAll(async () => {
    before = await createTestDatabase({ skip: ["20261221"] });
    await before.owner(`
      insert into public.waitlist_entries (email, referral_code, status, consent_at, created_at) values
        ('consented@test', 'C1', 'pending', now() - interval '3 days', now() - interval '5 days'),
        ('plain@test', 'C2', 'pending', null, now() - interval '4 days');
      insert into public.waitlist_entries (email, referral_code, status, referred_by_id, created_at)
        select 'friend@test', 'C3', 'pending', id, now() - interval '2 days' from public.waitlist_entries where email = 'plain@test';
      update public.waitlist_entries set referral_count = 1, priority_score = 10 where email = 'plain@test'`);
    await before.owner(file(OPT_IN_MIGRATION));
  }, 120_000);
  afterAll(() => before.close());

  it("treats everyone already there as confirmed, once", async () => {
    const rows = await before.owner("select email, confirmed_at, created_at, consent_at from public.waitlist_entries order by email");
    for (const r of rows) expect(r.confirmed_at, r.email).toEqual(r.consent_at ?? r.created_at);
    await before.owner(file(OPT_IN_MIGRATION));
    const [fresh] = await before.owner("select * from public.waitlist_join('new@test')");
    await before.owner(file(OPT_IN_MIGRATION));
    expect((await before.owner(`select confirmed_at from public.waitlist_entries where id = '${fresh.entry_id}'`))[0].confirmed_at).toBeNull();
  });

  it("re-runs every waitlist migration in order, and the new one twice", async () => {
    const db = await createTestDatabase({ skip: ["20261221"] });
    try {
      for (const name of [
        MIGRATION,
        "20261201130000_waitlist_signup_gate.sql",
        "20261201140000_waitlist_console.sql",
        "20261220120000_waitlist_hardening.sql",
        OPT_IN_MIGRATION,
        OPT_IN_MIGRATION,
      ])
        await db.owner(file(name));
      expect((await db.owner("select * from public.admin_waitlist_stats()"))[0]).toHaveProperty("failed_emails");
    } finally {
      await db.close();
    }
  }, 120_000);

  it("can take back a referral credited before double opt-in", async () => {
    await before.owner("delete from public.waitlist_entries where email = 'friend@test'");
    expect((await before.owner("select referral_count, priority_score from public.waitlist_entries where email = 'plain@test'"))[0])
      .toEqual({ referral_count: 0, priority_score: 0 });
  });
});
