-- What plans sell is enforced where it's written. Until now seats, rooms, workspaces and paid link
-- settings were checked by our server only, and the Supabase API let members skip it.
--
-- BEFORE APPLYING: the app that writes these as the server must be live (server-writes.test.ts),
-- and 20261203120000 and 20261203130000 applied. Nothing is removed from workspaces already over a
-- limit; they can't add more. Safe to re-run.
-- Undo: drop the trg_server_only_*, trg_enforce_*, trg_guard_workspace_plan_columns and
-- trg_guard_delivery_link_columns triggers, and re-run the GRANTs at the end of this file.

-- 1. A plan feature as it applies to a workspace: its override, else its plan's.
CREATE OR REPLACE FUNCTION public.workspace_feature(ws_id uuid, key text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT f.features -> key FROM public.workspace_features f WHERE f.workspace_id = ws_id),
    (SELECT CASE WHEN p.features = '{}'::jsonb
              THEN (SELECT st.features -> key FROM public.plans st WHERE st.slug = 'starter')
              ELSE p.features -> key END
     FROM public.plans p WHERE p.id = public.workspace_effective_plan_id(ws_id)))
$$;
REVOKE ALL ON FUNCTION public.workspace_feature(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_feature(uuid, text) TO service_role;

-- 2. Written by the server only. A trigger as well as the missing privilege: running an older
--    migration again would grant the privilege back. Cascades and SECURITY DEFINER code run as
--    their owner and aren't affected.
CREATE OR REPLACE FUNCTION public.server_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION '% on % is done by the server', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.server_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_server_only_workspaces ON public.workspaces;
CREATE TRIGGER trg_server_only_workspaces BEFORE INSERT OR DELETE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.server_only();
DROP TRIGGER IF EXISTS trg_server_only_invitations ON public.workspace_invitations;
CREATE TRIGGER trg_server_only_invitations BEFORE INSERT OR UPDATE OR DELETE ON public.workspace_invitations
  FOR EACH ROW EXECUTE FUNCTION public.server_only();
DROP TRIGGER IF EXISTS trg_server_only_members ON public.workspace_members;
CREATE TRIGGER trg_server_only_members BEFORE INSERT ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.server_only();
DROP TRIGGER IF EXISTS trg_server_only_deliveries ON public.deliveries;
CREATE TRIGGER trg_server_only_deliveries BEFORE INSERT ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.server_only();
DROP TRIGGER IF EXISTS trg_server_only_share_links ON public.share_links;
CREATE TRIGGER trg_server_only_share_links BEFORE INSERT OR UPDATE OR DELETE ON public.share_links
  FOR EACH ROW EXECUTE FUNCTION public.server_only();

REVOKE INSERT, DELETE ON public.workspaces FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.workspace_invitations FROM authenticated;
REVOKE INSERT ON public.workspace_members FROM authenticated;
REVOKE INSERT ON public.deliveries FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.share_links FROM authenticated;

-- 3. Columns members can't change.
DROP TRIGGER IF EXISTS trg_guard_workspace_plan_columns ON public.workspaces;
CREATE TRIGGER trg_guard_workspace_plan_columns BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.guard_immutable_columns('account_type', 'custom_domain', 'slug');

DROP TRIGGER IF EXISTS trg_guard_delivery_link_columns ON public.deliveries;
CREATE TRIGGER trg_guard_delivery_link_columns BEFORE UPDATE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.guard_immutable_columns(
    'passcode_hash', 'share_token', 'expires_at', 'is_download_allowed', 'is_comment_allowed', 'notify_on_download',
    'silo_status', 'silo_archived_at', 'silo_restore_requested_at', 'silo_restore_tier', 'silo_restored_at', 'silo_metadata');

-- 4. Room limit. Locks the workspace row, so parallel inserts are counted one after the other.
CREATE OR REPLACE FUNCTION public.enforce_room_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_limit integer; v_count integer;
BEGIN
  -- Same rule as countsAsRoom() in core/entities/delivery.ts.
  IF NEW.status = 'archived' OR (NEW.is_recovery AND NEW.status = 'draft') THEN RETURN NEW; END IF;
  -- Only a new room or one leaving the archive counts; editing a room over the limit still works.
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'archived'
     AND NOT (OLD.is_recovery AND OLD.status = 'draft') THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.workspaces WHERE id = NEW.workspace_id FOR NO KEY UPDATE;
  v_limit := COALESCE((public.workspace_feature(NEW.workspace_id, 'client_links') #>> '{}')::integer, 1);
  IF v_limit = -1 THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_count FROM public.deliveries d
  WHERE d.workspace_id = NEW.workspace_id AND d.status IS DISTINCT FROM 'archived' AND d.id <> NEW.id
    AND NOT (d.is_recovery AND d.status = 'draft');
  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'room_limit_reached' USING ERRCODE = 'P0001', DETAIL = v_limit::text;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_room_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_enforce_room_limit ON public.deliveries;
CREATE TRIGGER trg_enforce_room_limit BEFORE INSERT OR UPDATE OF status ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_room_limit();

-- 5. Seats: counted when someone joins, whoever made the invitation. Owners don't go through it.
CREATE OR REPLACE FUNCTION public.enforce_seat_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid; v_limit integer; v_count integer;
BEGIN
  SELECT owner_id INTO v_owner FROM public.workspaces WHERE id = NEW.workspace_id FOR NO KEY UPDATE;
  IF NEW.user_id = v_owner THEN RETURN NEW; END IF;
  v_limit := COALESCE((public.workspace_feature(NEW.workspace_id, 'team_seats') #>> '{}')::integer, 1);
  -- The owner holds a seat, with or without a membership row.
  SELECT 1 + count(*) INTO v_count FROM public.workspace_members m
  WHERE m.workspace_id = NEW.workspace_id AND m.user_id <> v_owner;
  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'seat_limit_reached' USING ERRCODE = 'P0001', DETAIL = v_limit::text;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_seat_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_enforce_seat_limit ON public.workspace_members;
CREATE TRIGGER trg_enforce_seat_limit BEFORE INSERT ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_seat_limit();

-- 6. Invitations end within 14 days; six workspaces per owner (the first, and five more). The lock
--    makes simultaneous creations take turns.
CREATE OR REPLACE FUNCTION public.limit_invitation_expiry()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.expires_at IS NULL OR NEW.expires_at > now() + interval '14 days' THEN
    NEW.expires_at := now() + interval '14 days';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.limit_invitation_expiry() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_limit_invitation_expiry ON public.workspace_invitations;
CREATE TRIGGER trg_limit_invitation_expiry BEFORE INSERT ON public.workspace_invitations
  FOR EACH ROW EXECUTE FUNCTION public.limit_invitation_expiry();
UPDATE public.workspace_invitations SET expires_at = now() + interval '14 days'
WHERE status = 'pending' AND (expires_at IS NULL OR expires_at > now() + interval '14 days');

CREATE OR REPLACE FUNCTION public.enforce_workspace_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('workspaces:' || NEW.owner_id::text, 0));
  IF (SELECT count(*) FROM public.workspaces w WHERE w.owner_id = NEW.owner_id) >= 6 THEN
    RAISE EXCEPTION 'workspace_limit_reached' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_workspace_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_enforce_workspace_limit ON public.workspaces;
CREATE TRIGGER trg_enforce_workspace_limit BEFORE INSERT ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.enforce_workspace_limit();

-- Undo grants:
--   GRANT INSERT, DELETE ON public.workspaces TO authenticated;
--   GRANT INSERT, UPDATE, DELETE ON public.workspace_invitations, public.share_links TO authenticated;
--   GRANT INSERT ON public.workspace_members, public.deliveries TO authenticated;
