-- Billing of The Silo's add-on: when it renews or ends, a payment that failed, and an add-on lowered
-- to 0 TB, which now ends with the same 90 days as a cancelled one instead of locking at once.
-- Needs 20261210120000 and 20261211120000. The app works with and without it. Safe to re-run.
-- Undo: re-run workspace_addon_lapse() and silo_usage() from 20261210120000, drop silo_billing() and the columns.

ALTER TABLE public.workspace_addons ADD COLUMN IF NOT EXISTS cancel_at timestamptz;
ALTER TABLE public.workspace_addons ADD COLUMN IF NOT EXISTS past_due_at timestamptz;
-- The last size above 0: what the restores of the 90 days are measured by.
ALTER TABLE public.workspace_addons ADD COLUMN IF NOT EXISTS last_silo_tb integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.workspace_addon_lapse()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_live boolean := NEW.status IN ('active', 'trialing', 'past_due');
BEGIN
  IF v_live AND (NEW.kind <> 'silo' OR NEW.silo_tb > 0) THEN
    NEW.lapsed_at := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.lapsed_at := COALESCE(OLD.lapsed_at, now());
  ELSE
    NEW.lapsed_at := COALESCE(NEW.lapsed_at, now());
  END IF;
  IF NEW.status = 'past_due' THEN
    NEW.past_due_at := COALESCE(CASE WHEN TG_OP = 'UPDATE' THEN OLD.past_due_at END, NEW.past_due_at, now());
  ELSE
    NEW.past_due_at := NULL;
  END IF;
  IF NEW.silo_tb > 0 THEN
    NEW.last_silo_tb := NEW.silo_tb;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.last_silo_tb := OLD.last_silo_tb;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.workspace_addon_lapse() FROM PUBLIC, anon, authenticated;
-- The trigger fills the new columns of the rows already there.
UPDATE public.workspace_addons SET updated_at = updated_at WHERE kind = 'silo';

CREATE OR REPLACE FUNCTION public.silo_usage(p_workspace uuid)
RETURNS TABLE (capacity_bytes bigint, used_bytes bigint, reserved_bytes bigint, allowance_bytes bigint,
               restored_bytes bigint, lapsed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH tb AS (
    SELECT COALESCE(
        (SELECT (f.features ->> 'silo_tb')::bigint FROM public.workspace_features f WHERE f.workspace_id = p_workspace),
        (SELECT sum(a.silo_tb) FROM public.workspace_addons a
         WHERE a.workspace_id = p_workspace AND a.status IN ('active', 'trialing', 'past_due')), 0) AS now_tb,
      COALESCE((SELECT max(a.last_silo_tb) FROM public.workspace_addons a
         WHERE a.workspace_id = p_workspace AND a.lapsed_at > now() - interval '90 days'), 0) AS lapsed_tb,
      (SELECT max(a.lapsed_at) FROM public.workspace_addons a
         WHERE a.workspace_id = p_workspace AND a.kind = 'silo') AS lapsed_at
  )
  SELECT (tb.now_tb * 1099511627776)::bigint,
    COALESCE((SELECT sum(o.bytes) FROM public.silo_objects o
              WHERE o.workspace_id = p_workspace AND o.state IN ('uploading', 'stored')), 0)::bigint,
    COALESCE((SELECT sum(greatest(0, j.bytes - COALESCE((SELECT sum(o.bytes) FROM public.silo_objects o
                WHERE o.job_id = j.id AND o.state IN ('uploading', 'stored')), 0)))
              FROM public.silo_jobs j
              WHERE j.workspace_id = p_workspace AND j.kind = 'archive' AND j.state IN ('queued', 'waiting')), 0)::bigint,
    (CASE WHEN tb.now_tb > 0 THEN tb.now_tb ELSE tb.lapsed_tb END * 549755813888)::bigint,
    COALESCE((SELECT sum(j.bytes) FROM public.silo_jobs j
              WHERE j.workspace_id = p_workspace AND j.kind = 'restore' AND j.state <> 'failed'
                AND j.created_at > now() - interval '1 year'), 0)::bigint,
    CASE WHEN tb.now_tb > 0 THEN NULL ELSE tb.lapsed_at END
  FROM tb
$$;

-- Always one row: storage we gave (the silo_tb override, which is the total), and the paid add-on.
CREATE OR REPLACE FUNCTION public.silo_billing(p_workspace uuid)
RETURNS TABLE (granted_tb bigint, subscription_id text, paid_tb integer, status text,
               current_period_end timestamptz, cancel_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT (f.features ->> 'silo_tb')::bigint FROM public.workspace_features f WHERE f.workspace_id = p_workspace),
    a.stripe_subscription_id, a.silo_tb, a.status, a.current_period_end, a.cancel_at
  FROM (SELECT 1) one LEFT JOIN LATERAL (
    SELECT w.* FROM public.workspace_addons w
    WHERE w.workspace_id = p_workspace AND w.kind = 'silo' AND w.status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused')
    ORDER BY (w.status IN ('active', 'trialing')) DESC, w.updated_at DESC LIMIT 1
  ) a ON true
$$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('silo_usage', 'silo_billing') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
