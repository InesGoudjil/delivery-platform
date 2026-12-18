-- Atomic reordering for delivery assets, standalone portfolio assets, and portfolio projects.
--
-- Accepts a full or partial ordered list of IDs within a scope (for example, the loaded prefix
-- of a paginated delivery or the filtered items of a tab) and assigns dense 0..N-1 positions
-- across the entire scope: supplied IDs come first in their exact order, followed by any
-- remaining items in the scope in their existing display order.
--
-- SECURITY INVOKER so existing Row-Level Security policies on assets and projects enforce
-- workspace editor permissions.

CREATE OR REPLACE FUNCTION public.reorder_assets(
  p_workspace_id uuid,
  p_delivery_id uuid,
  p_asset_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_updated integer := 0;
BEGIN
  IF p_workspace_id IS NULL THEN
    RETURN 0;
  END IF;

  WITH supplied AS (
    SELECT id, min(ord) AS ord
    FROM unnest(COALESCE(p_asset_ids, ARRAY[]::uuid[])) WITH ORDINALITY AS t(id, ord)
    GROUP BY id
  ),
  scoped AS (
    SELECT
      a.id,
      s.ord AS supplied_ord,
      a.sort_order,
      a.created_at
    FROM public.assets a
    LEFT JOIN supplied s ON s.id = a.id
    WHERE a.workspace_id = p_workspace_id
      AND a.is_archived = false
      AND (
        (p_delivery_id IS NOT NULL AND a.delivery_id = p_delivery_id)
        OR (p_delivery_id IS NULL AND a.delivery_id IS NULL AND a.is_portfolio = true)
      )
  ),
  ranked AS (
    SELECT
      id,
      (row_number() OVER (
        ORDER BY
          CASE WHEN supplied_ord IS NOT NULL THEN 0 ELSE 1 END,
          supplied_ord ASC NULLS LAST,
          sort_order ASC,
          created_at ASC,
          id ASC
      ) - 1)::integer AS new_sort_order
    FROM scoped
  )
  UPDATE public.assets a
  SET
    sort_order = r.new_sort_order,
    updated_at = now()
  FROM ranked r
  WHERE a.id = r.id
    AND a.sort_order IS DISTINCT FROM r.new_sort_order;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_assets(uuid, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_assets(uuid, uuid, uuid[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reorder_portfolio_projects(
  p_portfolio_id uuid,
  p_project_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_updated integer := 0;
BEGIN
  IF p_portfolio_id IS NULL THEN
    RETURN 0;
  END IF;

  WITH supplied AS (
    SELECT id, min(ord) AS ord
    FROM unnest(COALESCE(p_project_ids, ARRAY[]::uuid[])) WITH ORDINALITY AS t(id, ord)
    GROUP BY id
  ),
  scoped AS (
    SELECT
      p.id,
      s.ord AS supplied_ord,
      p.display_order,
      p.created_at
    FROM public.projects p
    LEFT JOIN supplied s ON s.id = p.id
    WHERE p.portfolio_id = p_portfolio_id
  ),
  ranked AS (
    SELECT
      id,
      (row_number() OVER (
        ORDER BY
          CASE WHEN supplied_ord IS NOT NULL THEN 0 ELSE 1 END,
          supplied_ord ASC NULLS LAST,
          display_order ASC,
          created_at DESC,
          id ASC
      ) - 1)::integer AS new_display_order
    FROM scoped
  )
  UPDATE public.projects p
  SET
    display_order = r.new_display_order,
    updated_at = now()
  FROM ranked r
  WHERE p.id = r.id
    AND p.display_order IS DISTINCT FROM r.new_display_order;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_portfolio_projects(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_portfolio_projects(uuid, uuid[]) TO authenticated, service_role;
