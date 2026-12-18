# Admin panel

`/admin` is for CineSpace staff (platform admins). It shows every workspace and user on the
platform, and lets admins:

- change plans, storage and roles;
- invite waitlist cohorts;
- sign users out, ban them and reset their two-factor sign-in;
- suspend workspaces.

Every change asks for a reason and is recorded.

## Who can use it

A platform admin is a user whose `user_profiles.platform_role` is `admin`. The role is always
read from the database, never from user metadata.

Admins need **two-factor sign-in** (an authenticator app, TOTP):

- On the first visit, `/admin` sends them to `/mfa` to scan a QR code and enter a code.
- After that, each new session asks for a 6-digit code before the admin panel opens.

Two settings matter when developing locally:

- **`ADMIN_MFA_OPTIONAL=true`** in `.env` turns the requirement off when your local Supabase has
  TOTP disabled. Production builds ignore it, and Vercel previews and staging are production
  builds.
- **Or turn TOTP on locally:** in `supabase/config.toml` (not in git), set `enroll_enabled = true`
  and `verify_enabled = true` under `[auth.mfa.totp]`.

### Making someone an admin

1. Open **Users**, click **⋯** on the user's row, then **Make platform admin…**, and give a reason.
2. On their first visit they're asked to set up two-factor sign-in.

To remove someone's admin role, use the same menu. Nobody can remove their own admin role, so
there's always at least one admin left.

**The first admin**, or if no admin is left: the database only accepts role changes made from a
platform admin's own session (the `prevent_role_escalation` trigger). Run this in the Supabase SQL
editor instead:

```sql
begin;
alter table public.user_profiles disable trigger trg_prevent_role_escalation;
update public.user_profiles set platform_role = 'admin' where id = '<user id>';
alter table public.user_profiles enable trigger trg_prevent_role_escalation;
commit;
```

**An admin who lost their authenticator:** delete their factor with the service role key
(`supabase.auth.admin.mfa.deleteFactor({ userId, id })`). They then set up a new one at `/mfa`.

## What it shows

| Page | What's on it |
| --- | --- |
| Overview | Workspaces, paying subscriptions, MRR, storage, deliveries and users. What needs a look: past-due payments, trials ending, storage above 90%, failed notifications, overdue comment emails, a scheduler that has stopped. Trends over 30 days, 90 days or 12 months: sign-ups, new workspaces, deliveries, approvals, and MRR by plan. Recent admin changes |
| Workspaces | Every workspace with its owner's email, plan, subscription, storage, deliveries, members and last activity. Search, filters, sorting and pages; the URL keeps them, so a view can be shared |
| Workspace page | Plan and billing, with links to the Stripe customer and subscription. Storage by kind, deliveries (titles and counts only), members, feature overrides, recent notifications and this workspace's admin history |
| Users | Every account from Supabase Auth: email, confirmed or not, role, workspaces, last sign-in, two-factor, banned |
| User page | Their workspaces and roles, devices, two-factor methods and admin history |
| Plans & subscriptions | Plans (create, edit, archive) and every subscription |
| Waitlist | Four tabs. **People:** everyone, with search, filters, each person's page, and export. **Invites:** preview and invite the next group, outstanding invites, failed emails. **Broadcasts:** write, test and send an email. **Settings:** the waitlist mode switch, joining, referrals, invite days and whether the scheduler runs. See [The waitlist](#the-waitlist) |
| Notifications | Every email and WhatsApp message with its status and error; recipients shortened (`cl•••@example.com`). Comments waiting to be sent, and when the scheduler last ran |
| Site settings | What visitors of the public site see. For now, the demo room: which delivery `/demo` shows, and whether the landing page links to it |
| Audit log | Every admin change: who, what, why, before and after |

**Search (⌘K or Ctrl+K, or the box in the sidebar)** finds:

- workspaces, by name, slug, owner email or ID;
- users, by email, name or ID;
- deliveries, by title or exact share token.

It also jumps to any admin page.

Things to know about the numbers:

- **They're real.** They're computed in the database, one query per page. When something can't
  load, the page says so instead of showing a made-up value.
- **MRR is the list price:** active subscriptions only, annual prices divided by 12, before any
  discount. Net revenue is in the Stripe dashboard.
- **Admins see metadata, not content:** titles, counts, sizes and statuses, never the client's
  films.

## Changing things

Every change asks for a reason, and every attempt is written to the audit log, including the ones
that fail. An entry records who made the change, the target, the reason, before and after, the
request ID and the IP address. Entries can't be edited or deleted. Each admin can make up to 60
changes per 10 minutes.

| Change | Rule |
| --- | --- |
| A workspace's plan | Only for workspaces that don't pay through Stripe, such as beta testers and comped accounts. For Stripe-billed workspaces, change the subscription in Stripe: the webhook would overwrite a change made here. |
| A plan's price | Not when Stripe charges the plan, because Stripe prices can't change. Create a plan with the new price, then archive the old one. |
| Deleting a plan | Plans with subscribers are archived instead. The starter plan can't be deleted. |
| Storage override | Added to the workspace's other overrides without touching them. Remove it to go back to the plan's limit. |
| Platform role | You can't remove your own. |
| Waitlist invites | Sent emails can't be called back, but an unused invite can be taken back. An email that fails is retried, then shown under Invites. |
| Deleting a waitlist person | Type their email to confirm. Their account, if they made one, stays. The audit log keeps no address. |
| Waitlist broadcast | A draft can't be edited. Test it on yourself first, then type the number of recipients. Unsubscribed and rejected people are left out. |
| Sign out everywhere | Every device is signed out at once and every Supabase login ends. They can sign in again. Not on yourself. |
| Ban | 24 hours, 7 days, 30 days or until lifted. They're signed out everywhere. Not on yourself or another platform admin: remove the role first. |
| Reset two-factor | Removes all their authenticators and signs them out. Their next sign-in is password only, and they can set up a new one. Check it's really them first. Not on yourself. |
| New client | Makes an account and a Free workspace for someone you're in touch with, and gives them a setup link. See [New client accounts](#new-client-accounts). |
| Send a new setup link | Only for accounts nobody has signed in to yet. The previous link stops working. |
| Suspend a workspace | Type its slug to confirm. Lift it from the same menu. |
| The demo room | Choose the delivery by pasting its review link. The landing page links to it only while it's switched on and the room opens for anyone. See [The demo room](#the-demo-room). |

Admins can't send a password-reset or confirmation email to someone who already uses their
account. Setup links (below) are only for accounts nobody has signed in to yet; anyone else resets
their password from the sign-in page.

## The waitlist

- **Waitlist mode** closes the landing page (visitors go to `/waitlist`) and makes sign-up need an
  invite. Client rooms, portfolios, sign-in, invites, setup links and this panel always work. The
  switch takes up to 30 seconds. `WAITLIST_OVERRIDE=on|off` wins over it for the pages.
- **Sign-up is checked three times:** by the page, by the sign-up action, and by the database's
  `waitlist_before_user_created` hook. Only the hook stops Google sign-up and direct calls to
  Supabase, and only once it's enabled (docs/auth.md).
- **An invite** works once, for the days set in Settings, and only with the address it was sent to.
  Only the hash of its link is stored.
- **Place in the queue:** priority first, then who joined first. Each referral adds points. Aliases
  of one inbox count once.
- **Emails** go through an outbox (docs/notifications.md). People's place and referral link only go
  to their inbox, so the site never says whether an address is on the list.
- **Unsubscribing** stops reminders and broadcasts, not confirmations or invites.

## New client accounts

**Users → New client** makes an account for someone you're in touch with, so they don't have to
sign up themselves. Fill in their name and email, and their studio's name if it differs from
theirs. Then:

1. The account is created with the email already confirmed and no password. The sign-up trigger
   gives it what any sign-up gets: a profile, a workspace and a Free trial. The studio name
   becomes the workspace's name and address.
2. They get a **setup link**, by email ("Welcome to CineSpace", from Pedro) or, with the email
   switched off, for you to send another way (WhatsApp, say). The dialog shows the link once.
   It's not stored anywhere you can see it again, and it's not in the audit log.
3. The link opens `/welcome/…`, where they choose a password. They're then signed in and land in
   their workspace. They can also skip it and use "Continue with Google" with the same address.

The link works **once, for 7 days**, and stops working as soon as anyone signs in to the account.
If it expires or the email goes astray, use **Send a new setup link** in the user's actions menu.
The old link stops working. Once they've signed in, they use "Forgot password" like anyone else.

Things to know:

- **Whoever opens the link can choose the password.** Send it only to them, and don't open it
  yourself: it would sign your browser out and into their account.
- **Check the email address.** A typo gives the account to whoever owns that address. If it
  happens, ban the account and create the right one.
- **The plan is Free**, as for any sign-up. Change it on the workspace page (the rules above apply).
- **Waitlist mode** doesn't stop them: setup links work, and the sign-up hook lets an address an admin is
  making an account for through.
- **How it works:** only a SHA-256 hash of the link's secret is kept, in the user's Supabase
  `app_metadata`, which only the service role can write. Opening the page changes nothing (email
  scanners that follow links don't use it up); sending the form sets the password, confirms the
  email and deletes the hash in one update. The code is in `core/security/account-setup.ts`.

## Suspension and reports

A suspended workspace:

- **its client links** show "This delivery is no longer available" to visitors, including media
  downloads;
- **its public portfolio** returns "not found";
- **its members** can sign in and look at their work, under a red banner. Changes are refused:
  uploads, edits, sending links, invites, role changes, and comments and approvals in the client
  room. Removing a member or revoking an invitation still works, since those only take access
  away;
- **the reason** stays internal (admin panel and audit log only).

Files on the public portfolio bucket are still reachable by anyone who has their exact address.

Every client room and portfolio has a **Report a problem** link in its footer. It opens an email
with the page's address to `NEXT_PUBLIC_ABUSE_EMAIL`, or, when that isn't set, to the address the
legal pages already publish. Set it to a monitored abuse@ inbox.

## The demo room

`/demo` is a real client room that anyone can open: the delivery chosen in **Site settings**.
Visitors can play the cuts, switch versions, leave timecoded notes and approve. None of it is
saved or sent: the room keeps it in their browser, and the server refuses guests' comments,
approvals and downloads on that delivery, whichever link they use. Nobody gets an email or a
WhatsApp message.

To set one up:

1. In a workspace you're a member of, make a delivery with a few short clips and a cover. Leave
   out the passcode and the expiry date. Keep the clips short, because Cloudflare Stream bills
   each minute watched.
2. Add the comments visitors should find. Write the client's comments from a private window
   *before* you choose the delivery: after that, guests' comments aren't saved. Comments from
   members of the workspace are always saved, and every visitor sees them.
3. Copy the delivery's review link from its share dialog. In **Site settings → Demo room**,
   choose **Choose the demo delivery…** and paste it.
4. Open `/demo` to check it, then choose **Show on the landing page**. The hero gets a "See a
   demo delivery" button, the menu a Demo link, and the client experience section a link too.

Good to know:

- **Watermark and white label** show only when the demo workspace's plan has them. Give that
  workspace Studio features with a feature override on its admin page.
- **Downloads** are always off for visitors in the demo room, whatever the delivery's setting.
- **Members** of the demo's workspace use the room as usual, under a note that what they do
  there is public.
- **When the room can't open** (passcode, expired link, archived, workspace suspended), the
  landing page hides its links and `/demo` shows the sample screen (`/delivery-view`). The card
  in Site settings says why.
- **Changing what's in it:** edit the delivery in the studio. To add client comments later,
  remove the demo room, add them from a private window, then choose the delivery again.

## Database

| Migration | Adds | Tests |
| --- | --- | --- |
| `20261113120000_admin_read_model_and_audit.sql` | `admin_audit_events` (append-only); `admin_workspace_overview()`, `admin_list_workspaces()`, `admin_list_users()`, `admin_platform_kpis()` | `tests/rls/admin-read-model.test.ts` |
| `20261113130000_admin_operations.sql` | `admin_end_all_auth_sessions()`; `system_heartbeats`, written by `/api/cron/notifications` on every run; `admin_daily_series()`; `admin_mrr_by_plan()` | `tests/rls/admin-operations.test.ts` |
| `20261113140000_workspace_suspension.sql` | `workspaces.suspended_at`, `suspended_reason` and `suspended_by` (tenants can't set them); the read-model functions again, with suspension | `tests/rls/workspace-suspension.test.ts` |
| `20261115120000_site_settings.sql` | `site_settings`: one row per site-wide setting, each defined in `lib/site-settings.ts` (the first is `demo_room`) | `tests/unit/site-settings.test.ts` |

Only the service role can use the admin functions and tables, because they read `auth.users`.

Apply the migrations in order like the others (`npx supabase db push`, see
[database-migrations.md](database-migrations.md)). Until they're applied, the admin pages show
"Couldn't load…".

The admin panel needs `SUPABASE_SERVICE_ROLE_KEY`. It never falls back to the anon key.

## For developers

- **Access.**
  - Every admin page calls `requirePlatformAdminPage()` itself, because Next.js doesn't re-run a
    layout on every navigation.
  - Admin data comes from `getPlatformAdminServices()` (`core/admin/context.ts`). It checks the
    role and two-factor session first, then uses the service role.
  - Don't use `getServerAdminServices()` in admin code.
- **Changes.** Write them with `createPlatformAdminAction()` (`app/actions/safe-action.ts`), which
  handles the reason, the rate limit and the audit event. List each new action in
  `SERVICE_ROLE_ACTIONS` in `tests/security/server-actions-auth.test.ts`, with why it's safe.
- **A new section:**
  1. Add a folder under `app/(admin)/admin/`.
  2. Add an entry in `app/(admin)/_modules/registry.ts`; the sidebar and the attention badges
     come from it.
  3. Build lists with `AdminDataTable`, with their URL parsers in `app/(admin)/_lib/search-params.ts`.
  4. Put reads in `core/admin/read-model.ts`.
- **Slow pages.** Each admin query is timed. Over 300 ms it logs a warning with the request ID, so
  slow pages show up in the logs. The rest of the app logs its queries the same way
  ([query-logs.md](query-logs.md)).

## When something looks wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Couldn't load …" on admin pages | The migration isn't applied, or `SUPABASE_SERVICE_ROLE_KEY` isn't set | Apply the migration, or set the key |
| You're sent to `/mfa` | This session hasn't passed the two-factor check yet | Enter the code from your authenticator app |
| "Two-factor check unavailable" on `/mfa` | TOTP is off for the Supabase project, or the user has too many factors | Turn on TOTP in the project's MFA settings; delete old factors |
| "This workspace is billed through Stripe…" | Expected | Change the subscription in Stripe |
| `/demo` shows the sample screen | No demo room is chosen, or visitors can't open it | The Demo room card in Site settings says which; fix the delivery in the studio |
| "The scheduler has never run" on the overview | Nothing calls `/api/cron/notifications` yet | Set up the schedule ([notifications.md](notifications.md), step 3) |
