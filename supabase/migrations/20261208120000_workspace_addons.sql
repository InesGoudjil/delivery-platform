-- Add-ons follow their own Stripe subscription: the webhook writes a row per subscription, and the
-- storage goes when it ends. Until now the +1 TB add-on was stored as a permanent total.
--
-- Workspaces that bought it before have a storage_gb override, which still wins: compare each with
-- Stripe, then clear the override by hand (docs/database-migrations.md). Never clear one an admin set.
-- The app works with and without this migration. Safe to re-run.
-- Undo: re-run admin_workspace_overview() from 20261203130000, drop the function and the table.

CREATE TABLE IF NOT EXISTS public.workspace_addons (
  stripe_subscription_id text PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('storage')),
  storage_gb integer NOT NULL DEFAULT 0 CHECK (storage_gb >= 0),
  status text NOT NULL,
  current_period_end timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workspace_addons_workspace_idx ON public.workspace_addons (workspace_id);
COMMENT ON TABLE public.workspace_addons IS
  'Add-ons, one row per Stripe subscription, with Stripe''s status. Service role only.';
ALTER TABLE public.workspace_addons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_addons FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_addons TO service_role;
DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.workspace_addons;
    CREATE POLICY "Two-factor sign-in finished" ON public.workspace_addons
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END $$;

-- Same statuses as addonCounts() in core/repositories/workspace-addon.repository.ts.
CREATE OR REPLACE FUNCTION public.workspace_addon_storage_gb(ws_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(sum(a.storage_gb), 0)::bigint FROM public.workspace_addons a
  WHERE a.workspace_id = ws_id AND a.status IN ('active', 'trialing', 'past_due')
$$;
REVOKE ALL ON FUNCTION public.workspace_addon_storage_gb(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_addon_storage_gb(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_workspace_overview()
RETURNS TABLE (
  id uuid,
  brand_name text,
  slug text,
  account_type text,
  created_at timestamptz,
  owner_id uuid,
  owner_email text,
  owner_name text,
  plan_id uuid,
  plan_name text,
  plan_slug text,
  plan_price_cents integer,
  plan_currency text,
  plan_interval text,
  subscription_status text,
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  -- Billed through Stripe: plan changes must go through Stripe, or the webhook overwrites them.
  stripe_billed boolean,
  effective_plan_slug text,
  storage_used_bytes bigint,
  storage_limit_gb numeric,
  -- The numeric storage_gb override, when there is one.
  storage_override_gb numeric,
  deliveries_count integer,
  active_deliveries_count integer,
  members_count integer,
  last_activity_at timestamptz,
  has_overrides boolean,
  suspended_at timestamptz,
  suspended_reason text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH delivery_counts AS (
    SELECT
      d.workspace_id,
      count(*)::integer AS deliveries_count,
      (count(*) FILTER (WHERE d.status IS DISTINCT FROM 'archived'))::integer AS active_deliveries_count,
      max(d.updated_at) AS last_delivery_at
    FROM public.deliveries d
    GROUP BY d.workspace_id
  ),
  member_counts AS (
    SELECT m.workspace_id, count(*)::integer AS members_count
    FROM public.workspace_members m
    GROUP BY m.workspace_id
  )
  SELECT
    w.id,
    w.brand_name,
    w.slug,
    w.account_type,
    w.created_at,
    w.owner_id,
    u.email::text,
    up.full_name,
    p.id,
    p.name,
    p.slug,
    p.price_cents,
    p.currency,
    p.billing_interval,
    s.status,
    s.trial_ends_at,
    s.current_period_end,
    (s.payment_provider_sub_id IS NOT NULL),
    eff.slug,
    COALESCE(w.storage_used_bytes, 0)::bigint,
    COALESCE(
      CASE WHEN jsonb_typeof(wf.features -> 'storage_gb') = 'number'
        THEN (wf.features ->> 'storage_gb')::numeric END,
      CASE WHEN jsonb_typeof(eff.features -> 'storage_gb') = 'number'
        THEN (eff.features ->> 'storage_gb')::numeric + public.workspace_addon_storage_gb(w.id) END
    ),
    CASE WHEN jsonb_typeof(wf.features -> 'storage_gb') = 'number'
      THEN (wf.features ->> 'storage_gb')::numeric END,
    COALESCE(dc.deliveries_count, 0),
    COALESCE(dc.active_deliveries_count, 0),
    COALESCE(mc.members_count, 0),
    GREATEST(w.updated_at, w.created_at, dc.last_delivery_at),
    COALESCE(wf.features <> '{}'::jsonb, false),
    w.suspended_at,
    w.suspended_reason
  FROM public.workspaces w
  LEFT JOIN auth.users u ON u.id = w.owner_id
  LEFT JOIN public.user_profiles up ON up.id = w.owner_id
  LEFT JOIN public.subscriptions s ON s.workspace_id = w.id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  LEFT JOIN public.workspace_features wf ON wf.workspace_id = w.id
  LEFT JOIN delivery_counts dc ON dc.workspace_id = w.id
  LEFT JOIN member_counts mc ON mc.workspace_id = w.id
  LEFT JOIN LATERAL (
    SELECT candidate.slug, candidate.features
    FROM (
      SELECT 1 AS rank, ep.slug, ep.features
      FROM public.plans ep
      WHERE ep.id = public.workspace_effective_plan_id(w.id) AND ep.features <> '{}'::jsonb
      UNION ALL
      SELECT 2 AS rank, starter.slug, starter.features
      FROM public.plans starter
      WHERE starter.slug = 'starter'
    ) candidate
    ORDER BY candidate.rank
    LIMIT 1
  ) eff ON true
$$;
