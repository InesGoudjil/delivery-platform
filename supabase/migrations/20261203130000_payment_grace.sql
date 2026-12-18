-- When a payment fails, the plan stays until grace_ends_at, whatever Stripe does meanwhile (it may
-- cancel the subscription before the seven days are over). Set once per failure by the server; a
-- cancellation the customer chose has none.
--
-- workspace_effective_plan_id() is the database's one answer to "which plan applies", the same as
-- effectivePlan() in core/entities/subscription.ts (tests/rls/plan-rule.test.ts compares them).
--
-- The app works with and without this migration. Safe to re-run.
-- Undo: re-run 20261202120000, then drop the function and the column.

ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS grace_ends_at timestamptz;
COMMENT ON COLUMN public.subscriptions.grace_ends_at IS
  'After a failed payment: the plan applies until then. Null otherwise.';

-- Failures recorded before the column: current_period_end held when the payment failed.
UPDATE public.subscriptions SET grace_ends_at = current_period_end + interval '7 days'
WHERE status = 'past_due' AND grace_ends_at IS NULL AND current_period_end IS NOT NULL;

CREATE OR REPLACE FUNCTION public.workspace_effective_plan_id(ws_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT p.id
     FROM public.subscriptions s JOIN public.plans p ON p.id = s.plan_id
     WHERE s.workspace_id = ws_id AND (
       s.status = 'active'
       OR (s.status = 'trialing' AND (s.trial_ends_at IS NULL OR s.trial_ends_at >= now()))
       OR (s.status = 'past_due' AND COALESCE(s.grace_ends_at, s.current_period_end + interval '7 days') > now())
       OR (s.status = 'canceled' AND s.grace_ends_at > now())
     )),
    (SELECT p.id FROM public.plans p WHERE p.slug = 'starter'))
$$;
REVOKE ALL ON FUNCTION public.workspace_effective_plan_id(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_effective_plan_id(uuid) TO service_role;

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
        THEN (eff.features ->> 'storage_gb')::numeric END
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
