-- A deleted workspace disappears at once and is kept for 30 days. Its rows stay, hidden from
-- everyone but the server: members lose access, client rooms and the portfolio close.
-- The app works with and without this migration (deleting isn't offered without it). Safe to re-run.
-- To bring one back within 30 days (its subscriptions stay cancelled):
--   update public.workspaces set deletion_requested_at = null, deletion_requested_by = null where id = '…';
-- Undo: re-run the three functions from 20261207120000 and 20261111120100, drop the policy, the
-- trigger and the columns.

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS deletion_requested_by uuid;
COMMENT ON COLUMN public.workspaces.deletion_requested_at IS
  'Set when its owner deleted the workspace: hidden from then on, purged 30 days later. Server only.';
CREATE INDEX IF NOT EXISTS idx_workspaces_deletion ON public.workspaces (deletion_requested_at)
  WHERE deletion_requested_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_guard_workspace_deletion ON public.workspaces;
CREATE TRIGGER trg_guard_workspace_deletion BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.guard_immutable_columns('deletion_requested_at', 'deletion_requested_by');

DROP POLICY IF EXISTS "Deleted workspaces are hidden" ON public.workspaces;
CREATE POLICY "Deleted workspaces are hidden" ON public.workspaces
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (deletion_requested_at IS NULL)
  WITH CHECK (deletion_requested_at IS NULL);

CREATE OR REPLACE FUNCTION public.has_workspace_role(ws_id uuid, min_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.workspaces d WHERE d.id = ws_id AND d.deletion_requested_at IS NOT NULL) AND (
    EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = ws_id AND w.owner_id = auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.workspace_members m
      WHERE m.workspace_id = ws_id
        AND m.user_id = auth.uid()
        -- Read-only members rank as viewers.
        AND array_position(ARRAY['viewer', 'editor', 'admin', 'owner'], CASE WHEN m.read_only_at IS NULL THEN m.role ELSE 'viewer' END)
            >= array_position(ARRAY['viewer', 'editor', 'admin', 'owner'], min_role)
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_workspace_admin(ws_id uuid, u_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (u_id = auth.uid() OR auth.role() = 'service_role')
    AND NOT EXISTS (SELECT 1 FROM public.workspaces d WHERE d.id = ws_id AND d.deletion_requested_at IS NOT NULL)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members
      WHERE workspace_id = ws_id AND user_id = u_id AND role IN ('owner', 'admin') AND read_only_at IS NULL
    );
$$;

CREATE OR REPLACE FUNCTION public.is_workspace_member(ws_id uuid, u_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (u_id = auth.uid() OR auth.role() = 'service_role')
    AND NOT EXISTS (SELECT 1 FROM public.workspaces d WHERE d.id = ws_id AND d.deletion_requested_at IS NOT NULL)
    AND EXISTS (
      SELECT 1 FROM public.workspace_members
      WHERE workspace_id = ws_id AND user_id = u_id
    );
$$;
