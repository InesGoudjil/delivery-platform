# Workspaces and billing: how it works, and how to release it

One workspace has one plan, upgraded in place. Stripe's current state decides the plan; the database enforces what plans
sell. Design and findings: `plans/workspace-billing-fix-plan-2026-11-30.md`.

## Release order

The app works without these migrations, so **deploy first, then apply them in order**. Try it on staging before production.

| Migration | Does | Before applying |
|---|---|---|
| 20261202120000_admin_effective_plan_billing_rules | Admin: retired plans, grace | – |
| 20261203120000_recovery_rooms | The Trash recovery room | – |
| 20261203130000_payment_grace | Grace date, one SQL plan rule | – |
| 20261204120000_database_locks | Seats, rooms, workspaces, paid link settings | App **live**; preflight 1–3 |
| 20261205120000_clean_signup | Sign-up, free plan, reserved addresses | Preflight 4; sign up once right after |
| 20261206120000_billing_owner_only | Billing rows for owners only | – |
| 20261207120000_billing_lifecycle | Billing emails, read-only members | Preflight 1: anyone over gets 14 days and an email |
| 20261208120000_workspace_addons | Add-ons follow Stripe | Preflight 5 |
| 20261209120000_workspace_deletion | Delete workspace | – |
| 20261210120000_silo, 20261211120000_silo_scale, 20261212120000_silo_billing, 20261213120000_silo_operations | The Silo: see [silo-operations.md](silo-operations.md) | Off until SILO_ENABLED and AWS are set |
| 20261215120000_team_security | Team invitations, suspension, notification history | App **live** |

Don't re-run older migrations after the locks: several re-grant rights. Triggers still refuse, but run the REVOKEs of
20261204120000 again if you had to. Each file's header says how to undo it.

## Preflight (read-only)

```sql
-- 1. Over the seat or room limit (after 20261203130000; override aside)
select w.id, w.slug, p.name,
  1 + (select count(*) from workspace_members m where m.workspace_id = w.id and m.user_id <> w.owner_id) as members,
  coalesce((f.features ->> 'team_seats')::int, (p.features ->> 'team_seats')::int, 1) as seats,
  (select count(*) from deliveries d where d.workspace_id = w.id and d.status is distinct from 'archived') as rooms,
  coalesce((f.features ->> 'client_links')::int, (p.features ->> 'client_links')::int, 1) as room_limit
from workspaces w
join plans p on p.id = workspace_effective_plan_id(w.id)
left join workspace_features f on f.workspace_id = w.id;

-- 2. Owners without a membership row: must be empty
select w.id, w.slug from workspaces w where not exists
  (select 1 from workspace_members m where m.workspace_id = w.id and m.user_id = w.owner_id);

-- 3. Owners of many workspaces (the limit is 6), and invitations without an end
select owner_id, count(*) from workspaces group by 1 having count(*) > 2;
select id, workspace_id, expires_at from workspace_invitations
where status = 'pending' and (expires_at is null or expires_at > now() + interval '14 days');

-- 4. Free subscriptions the backfill changes; workspaces on a reserved address (change by hand, tell the owner)
select s.status, s.currency, count(*) from subscriptions s join plans p on p.id = s.plan_id
where p.slug = 'starter' and s.payment_provider_sub_id is null group by 1, 2;
select id, slug from workspaces where slug in ('admin','api','auth','login','signup','deliver','p','r','demo','invite','welcome');

-- 5. People who bought the +1 TB add-on before: check each in Stripe, then clear its override by hand
select e.workspace_id, e.processed_at, f.features -> 'storage_gb' as override
from processed_billing_events e left join workspace_features f on f.workspace_id = e.workspace_id
where e.kind = 'checkout.storage_addon';
```

## Settings

- `NEXT_PUBLIC_APP_URL`: required, or checkout and billing emails stop.
- `CRON_SECRET` and the scheduler on `/api/cron/notifications`: billing emails, seats, deletions and the Stripe check run there.
- `WORKSPACE_PURGE_ENABLED`: exactly `true` erases workspaces 30 days after their owner deleted them. **Off by default.**
  Try it on staging with a throwaway workspace first.
- Stripe webhook: `checkout.session.completed`, `customer.subscription.created`, `.updated`, `.deleted`, `invoice.payment_succeeded`.
- Stripe dashboard: plan switching off in the portal, retries over 1 week, "limit customers to one subscription" on.
- R2 token: needs list and delete permission for the purge.

## Rules worth knowing

- **Failed payment:** plan kept 7 days (emails on day 0 and day 4), then Super 8 limits. Nothing is deleted, links stay live.
- **Fewer seats than members:** invitations are revoked, the owner is told, and after 14 days the newest members become
  read-only. An upgrade or a removal brings them back. The owner is never limited.
- **Add-ons** add to the plan's storage. An admin's `storage_gb` override is the total, and wins.
- **Deleting a workspace** cancels Stripe first and stops if Stripe fails. To bring one back within 30 days:
  `update workspaces set deletion_requested_at = null, deletion_requested_by = null where id = '…'` (its subscriptions stay cancelled).
- **Don't delete users in Supabase directly:** their workspaces go by cascade, without cancelling Stripe or erasing files.
- **Admin → Plans & subscriptions** shows the nightly comparison with Stripe. It changes nothing by itself.
