-- Calls the app's workers on a schedule, from this database. Run it by hand in the SQL editor, as it is:
-- not a migration. It works on any hosting plan, and on staging too (Vercel Cron only runs in production).
--
-- BEFORE: enable the extensions pg_cron and pg_net (Database -> Extensions), then store the app's
-- address and CRON_SECRET in Vault, once. Never commit them:
--   select vault.create_secret('https://YOUR-APP', 'app_url');
--   select vault.create_secret('YOUR CRON_SECRET', 'cron_secret');
-- To change one: select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), 'NEW');
--
-- Use the final address: a redirect (cinespace.pro -> www) isn't followed. Don't schedule the same route
-- elsewhere too. Safe to re-run. Undo: select cron.unschedule('silo-worker'), cron.unschedule('notifications-worker');

create schema if not exists scheduling;
revoke all on schema scheduling from public, anon, authenticated, service_role;

create or replace function scheduling.call_worker(p_path text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  v_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  if v_url is null or v_secret is null then
    raise exception 'Store app_url and cron_secret in Vault first.';
  end if;
  return net.http_get(
    url := rtrim(v_url, '/') || p_path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    -- The run goes on after this: the answer is only waited for so that it can be looked at.
    timeout_milliseconds := 290000
  );
end $$;
revoke all on function scheduling.call_worker(text) from public, anon, authenticated, service_role;

-- The Silo: every minute. Overlapping runs never share a job.
select cron.schedule('silo-worker', '* * * * *', $job$select scheduling.call_worker('/api/cron/silo')$job$);
-- Emails (The Silo's renewals too), seats, deletions and the Stripe check: every 5 minutes.
select cron.schedule('notifications-worker', '*/5 * * * *', $job$select scheduling.call_worker('/api/cron/notifications')$job$);
-- pg_cron keeps a row for every run, for ever, unless told otherwise.
select cron.schedule('clean-cron-history', '17 3 * * *', $job$delete from cron.job_run_details where end_time < now() - interval '7 days'$job$);

-- Two minutes later, all 200:
--   select id, status_code, timed_out, error_msg, created from net._http_response order by id desc limit 10;
