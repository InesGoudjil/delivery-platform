-- Sign-up makes a clean workspace: an address from the name (capitals kept as letters), never one
-- of the site's own routes, and a free plan that is simply active (no 7-day trial, USD).
--
-- A mistake here blocks every sign-up: tests/rls/signup.test.ts. Existing addresses aren't changed.
-- Safe to re-run. Undo: re-run handle_new_user() from the baseline, drop the trigger and the table.

CREATE TABLE IF NOT EXISTS public.reserved_workspace_slugs (slug text PRIMARY KEY);
COMMENT ON TABLE public.reserved_workspace_slugs IS
  'Addresses the site uses itself. Same list as lib/workspaces/reserved-slugs.ts.';
ALTER TABLE public.reserved_workspace_slugs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reserved_workspace_slugs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reserved_workspace_slugs TO service_role;
DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.reserved_workspace_slugs;
    CREATE POLICY "Two-factor sign-in finished" ON public.reserved_workspace_slugs
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END $$;
INSERT INTO public.reserved_workspace_slugs (slug) VALUES
  ('accept-terms'), ('actions'), ('admin'), ('api'), ('auth'), ('blog'),
  ('contact'), ('cookies'), ('copyright'), ('deliver'), ('delivery-view'), ('demo'),
  ('email-change'), ('forgot-password'), ('ingest'), ('invite'), ('login'), ('mfa'),
  ('new-workspace'), ('p'), ('privacy'), ('r'), ('refunds'), ('reset-password'),
  ('signup'), ('terms'), ('waitlist'), ('welcome')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_reserved_slug()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.slug IS DISTINCT FROM OLD.slug)
     AND EXISTS (SELECT 1 FROM public.reserved_workspace_slugs r WHERE r.slug = lower(NEW.slug)) THEN
    RAISE EXCEPTION 'The address "%" is reserved', NEW.slug USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_reserved_slug() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_reserved_slug ON public.workspaces;
CREATE TRIGGER trg_guard_reserved_slug BEFORE INSERT OR UPDATE OF slug ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_slug();

-- A free subscription is active. Only an explicit trial has an end.
ALTER TABLE public.subscriptions ALTER COLUMN status SET DEFAULT 'active';
ALTER TABLE public.subscriptions ALTER COLUMN trial_ends_at DROP DEFAULT;
ALTER TABLE public.subscriptions ALTER COLUMN currency SET DEFAULT 'USD';

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'full_name'), ''),
    NULLIF(btrim(new.raw_user_meta_data->>'name'), ''));
  v_base text;
  v_slug text;
  v_suffix int := 0;
  v_workspace_id uuid;
  v_plan_id uuid;
BEGIN
  INSERT INTO public.user_profiles (id, full_name, avatar_url, platform_role)
  VALUES (
    new.id,
    COALESCE(v_name, 'Creator'),
    new.raw_user_meta_data->>'avatar_url',
    'user' -- Hardcoded; never read metadata platform_role
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    avatar_url = EXCLUDED.avatar_url;

  -- Like slugBase() in core/services/workspace.service.ts.
  v_base := btrim(left(btrim(regexp_replace(lower(COALESCE(v_name, '')), '[^a-z0-9]+', '-', 'g'), '-'), 60), '-');
  IF v_base = '' THEN v_base := 'studio'; END IF;

  LOOP
    v_slug := CASE WHEN v_suffix = 0 THEN v_base ELSE v_base || '-' || v_suffix END;
    v_suffix := v_suffix + 1;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.workspaces w WHERE w.slug = v_slug)
      OR EXISTS (SELECT 1 FROM public.reserved_workspace_slugs r WHERE r.slug = v_slug);
    BEGIN
      -- account_type isn't read from the metadata: anyone can put anything there.
      INSERT INTO public.workspaces (owner_id, brand_name, slug)
      VALUES (new.id, COALESCE(v_name, 'My Studio'), v_slug)
      RETURNING id INTO v_workspace_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      -- Another sign-up took it in the meantime: try the next one.
      NULL;
    END;
  END LOOP;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_workspace_id, new.id, 'owner');

  SELECT id INTO v_plan_id FROM public.plans WHERE slug = 'starter' LIMIT 1;
  IF v_plan_id IS NOT NULL THEN
    INSERT INTO public.subscriptions (workspace_id, plan_id, status, trial_ends_at, currency)
    VALUES (v_workspace_id, v_plan_id, 'active', NULL, 'USD');
  END IF;

  RETURN new;
END;
$$;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- "Active" counts subscriptions that pay, now that free ones are active too.
CREATE OR REPLACE FUNCTION public.admin_platform_kpis()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH o AS (
    SELECT * FROM public.admin_workspace_overview()
  ),
  mrr AS (
    SELECT
      COALESCE(o.plan_currency, 'USD') AS currency,
      round(sum(CASE WHEN o.plan_interval = 'year' THEN o.plan_price_cents / 12.0
                     ELSE o.plan_price_cents END))::bigint AS amount_cents,
      count(*)::integer AS subscriptions
    FROM o
    WHERE o.subscription_status = 'active' AND o.plan_price_cents > 0
    GROUP BY COALESCE(o.plan_currency, 'USD')
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'workspaces', (SELECT count(*) FROM o),
    'workspaces_new_7d', (SELECT count(*) FROM o WHERE o.created_at >= now() - interval '7 days'),
    'users', (SELECT count(*) FROM auth.users u WHERE u.deleted_at IS NULL),
    'signups_7d', (
      SELECT count(*) FROM auth.users u
      WHERE u.deleted_at IS NULL AND u.created_at >= now() - interval '7 days'
    ),
    'subscriptions', jsonb_build_object(
      'active', (SELECT count(*) FROM o WHERE o.subscription_status = 'active' AND o.plan_price_cents > 0),
      'trialing', (SELECT count(*) FROM o WHERE o.subscription_status = 'trialing'),
      'past_due', (SELECT count(*) FROM o WHERE o.subscription_status = 'past_due'),
      'canceled', (SELECT count(*) FROM o WHERE o.subscription_status = 'canceled'),
      'none', (SELECT count(*) FROM o WHERE o.subscription_status IS NULL)
    ),
    'mrr', COALESCE(
      (SELECT jsonb_agg(
                jsonb_build_object('currency', m.currency, 'amount_cents', m.amount_cents, 'subscriptions', m.subscriptions)
                ORDER BY m.amount_cents DESC)
       FROM mrr m),
      '[]'::jsonb
    ),
    'trials_ending_3d', (
      SELECT count(*) FROM o
      WHERE o.subscription_status = 'trialing' AND o.trial_ends_at BETWEEN now() AND now() + interval '3 days'
    ),
    'storage_used_bytes', (SELECT COALESCE(sum(o.storage_used_bytes), 0) FROM o),
    'storage_provisioned_gb', (SELECT COALESCE(sum(o.storage_limit_gb) FILTER (WHERE o.storage_limit_gb > 0), 0) FROM o),
    'storage_high', (
      SELECT count(*) FROM o
      WHERE o.storage_limit_gb > 0 AND o.storage_used_bytes >= 0.9 * o.storage_limit_gb * 1073741824
    ),
    'deliveries', (SELECT count(*) FROM public.deliveries),
    'deliveries_7d', (SELECT count(*) FROM public.deliveries d WHERE d.created_at >= now() - interval '7 days'),
    'deliveries_30d', (SELECT count(*) FROM public.deliveries d WHERE d.created_at >= now() - interval '30 days'),
    'approvals_7d', (SELECT count(*) FROM public.deliveries d WHERE d.approved_at >= now() - interval '7 days'),
    'notifications_failed_24h', (
      SELECT count(*) FROM public.notification_logs n
      WHERE n.status = 'failed' AND n.created_at >= now() - interval '24 hours'
    ),
    -- A batch still waiting 15 minutes after its window closed means the scheduled
    -- notifications route isn't running.
    'comment_batches_overdue', (
      SELECT count(*) FROM public.comment_email_batches b WHERE b.send_at < now() - interval '15 minutes'
    ),
    'waitlist_pending', (SELECT count(*) FROM public.waitlist_entries e WHERE e.status = 'pending')
  )
$$;

-- Free workspaces made before this: nothing paid, nothing on trial.
UPDATE public.subscriptions s SET status = 'active', trial_ends_at = NULL, currency = 'USD'
FROM public.plans p
WHERE p.id = s.plan_id AND p.slug = 'starter' AND s.status = 'trialing' AND s.payment_provider_sub_id IS NULL;
