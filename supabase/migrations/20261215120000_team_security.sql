-- The team feature's rules, held by the database too (audit of 1 Dec 2026).
--
-- BEFORE APPLYING: the app that writes notification_logs as the server must be live
-- (core/container.ts), or emails are sent without being recorded. Safe to re-run.
-- Undo: drop the three triggers below and their functions; recreate the notification_logs and
-- workspace_settings write policies from the baseline; GRANT INSERT, UPDATE ON
-- public.notification_logs TO authenticated.

-- 1. Someone who stops managing the team loses the invitations they sent: otherwise an admin could
--    invite their own second address, be removed, and come back.
CREATE OR REPLACE FUNCTION public.revoke_invitations_of_former_manager()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.role IN ('owner', 'admin') AND NEW.read_only_at IS NULL THEN RETURN NULL; END IF;
  UPDATE public.workspace_invitations i SET status = 'revoked'
  WHERE i.workspace_id = OLD.workspace_id AND i.inviter_id = OLD.user_id AND i.status = 'pending'
    -- The owner in owner_id manages the team whatever their row says.
    AND NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = OLD.workspace_id AND w.owner_id = OLD.user_id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.revoke_invitations_of_former_manager() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_revoke_invitations_of_former_manager ON public.workspace_members;
CREATE TRIGGER trg_revoke_invitations_of_former_manager
  AFTER UPDATE OF role, read_only_at OR DELETE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.revoke_invitations_of_former_manager();

UPDATE public.workspace_invitations i SET status = 'revoked'
WHERE i.status = 'pending'
  AND NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = i.workspace_id AND w.owner_id = i.inviter_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.workspace_members m
    WHERE m.workspace_id = i.workspace_id AND m.user_id = i.inviter_id
      AND m.role IN ('owner', 'admin') AND m.read_only_at IS NULL);

-- Expired invitations no longer hold their address.
UPDATE public.workspace_invitations SET status = 'expired' WHERE status = 'pending' AND expires_at <= now();

-- 2. Nobody joins a suspended or deleted workspace, whoever adds them.
CREATE OR REPLACE FUNCTION public.refuse_joining_closed_workspace()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.workspaces w WHERE w.id = NEW.workspace_id AND w.owner_id <> NEW.user_id
      AND (w.suspended_at IS NOT NULL OR w.deletion_requested_at IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'workspace_closed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.refuse_joining_closed_workspace() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_refuse_joining_closed_workspace ON public.workspace_members;
CREATE TRIGGER trg_refuse_joining_closed_workspace BEFORE INSERT ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.refuse_joining_closed_workspace();

-- 3. Members' own sessions: no new owners (there is no ownership transfer), and no team changes
--    while suspended, except leaving. The server and cascades aren't limited. Not SECURITY DEFINER:
--    current_user tells them apart.
CREATE OR REPLACE FUNCTION public.guard_member_changes()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'UPDATE' AND NEW.role = 'owner' AND OLD.role IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'Nobody can be made owner' USING ERRCODE = '42501';
    END IF;
    IF NOT (TG_OP = 'DELETE' AND OLD.user_id = auth.uid())
       AND EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = OLD.workspace_id AND w.suspended_at IS NOT NULL) THEN
      RAISE EXCEPTION 'This workspace is suspended' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
REVOKE ALL ON FUNCTION public.guard_member_changes() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_member_changes ON public.workspace_members;
CREATE TRIGGER trg_guard_member_changes BEFORE UPDATE OR DELETE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_changes();

-- 4. Settings: has_workspace_role() knows read-only members and deleted workspaces; the baseline's
--    policies read the role directly.
DROP POLICY IF EXISTS "Workspace owners and admins can insert settings" ON public.workspace_settings;
CREATE POLICY "Workspace owners and admins can insert settings" ON public.workspace_settings
  FOR INSERT TO authenticated WITH CHECK (public.has_workspace_role(workspace_id, 'admin'));
DROP POLICY IF EXISTS "Workspace owners and admins can update settings" ON public.workspace_settings;
CREATE POLICY "Workspace owners and admins can update settings" ON public.workspace_settings
  FOR UPDATE TO authenticated
  USING (public.has_workspace_role(workspace_id, 'admin'))
  WITH CHECK (public.has_workspace_role(workspace_id, 'admin'));

-- 5. The notification history is written by the server only.
DROP POLICY IF EXISTS "Workspace members can record notification logs" ON public.notification_logs;
DROP POLICY IF EXISTS "Workspace members can update notification logs" ON public.notification_logs;
REVOKE INSERT, UPDATE, DELETE ON public.notification_logs FROM anon, authenticated;
