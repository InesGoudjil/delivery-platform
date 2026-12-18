-- Storage counter: apply the change instead of recounting the workspace.
--
-- Before this, every insert, update or delete of a file version (and every trash, restore or move
-- of a file) re-summed all of the workspace's active versions and rewrote workspaces.storage_used_bytes.
-- Uploading 300 photos ran 300 full-workspace sums, each holding the workspace row's lock until its
-- transaction ended. Now each row change adds or subtracts its own bytes, which costs the same
-- however big the workspace is.
--
-- What counts is unchanged (recalculate_workspace_storage, 20261211120000_silo_scale.sql): active
-- versions of files that aren't in Trash, plus 35% for videos with an HLS rendition.
-- recalculate_workspace_storage stays as the repair tool and for silo_commit, which skips the
-- triggers (cinespace.silo_commit) and counts once at the end.

-- Bytes one version counts for, given its file's type and Trash state. Mirrors the SUM in
-- recalculate_workspace_storage row by row (null sizes count as nothing there too).
CREATE OR REPLACE FUNCTION public.storage_bytes_of_version(
  p_size bigint,
  p_is_active boolean,
  p_hls_manifest_url text,
  p_asset_type text,
  p_asset_archived boolean
)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_is_active IS TRUE AND p_asset_archived IS FALSE THEN
      COALESCE(p_size, 0)
      + CASE WHEN p_asset_type <> 'photo_gallery' AND p_hls_manifest_url IS NOT NULL
             THEN COALESCE(ROUND(p_size * 0.35), 0)::bigint ELSE 0 END
    ELSE 0
  END
$$;

REVOKE ALL ON FUNCTION public.storage_bytes_of_version(bigint, boolean, text, text, boolean) FROM PUBLIC, anon, authenticated;

-- Adds delta bytes to one workspace's counter. No-op for a missing workspace, a zero delta, or
-- during silo_commit.
CREATE OR REPLACE FUNCTION public.add_workspace_storage(ws_id uuid, delta bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF ws_id IS NULL OR delta IS NULL OR delta = 0
     OR current_setting('cinespace.silo_commit', true) = 'on' THEN
    RETURN;
  END IF;

  UPDATE public.workspaces
  SET storage_used_bytes = COALESCE(storage_used_bytes, 0) + delta,
      updated_at = now()
  WHERE id = ws_id;
END;
$$;

REVOKE ALL ON FUNCTION public.add_workspace_storage(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_workspace_storage(uuid, bigint) TO service_role;

-- File versions: the old row's bytes out, the new row's bytes in.
-- When a version goes because its file was deleted (ON DELETE CASCADE), the file row is already
-- gone, so nothing is subtracted here; the statement trigger on assets below recounts instead.
CREATE OR REPLACE FUNCTION public.sync_workspace_storage_on_version_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_ws uuid;
  v_new_ws uuid;
  v_old_bytes bigint := 0;
  v_new_bytes bigint := 0;
BEGIN
  IF current_setting('cinespace.silo_commit', true) = 'on' THEN
    RETURN NULL;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT a.workspace_id,
           public.storage_bytes_of_version(OLD.file_size_bytes, OLD.is_active_version, OLD.hls_manifest_url, a.type, a.is_archived)
      INTO v_old_ws, v_old_bytes
      FROM public.assets a WHERE a.id = OLD.asset_id;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT a.workspace_id,
           public.storage_bytes_of_version(NEW.file_size_bytes, NEW.is_active_version, NEW.hls_manifest_url, a.type, a.is_archived)
      INTO v_new_ws, v_new_bytes
      FROM public.assets a WHERE a.id = NEW.asset_id;
  END IF;

  IF v_old_ws IS NOT DISTINCT FROM v_new_ws THEN
    PERFORM public.add_workspace_storage(v_new_ws, COALESCE(v_new_bytes, 0) - COALESCE(v_old_bytes, 0));
  ELSE
    PERFORM public.add_workspace_storage(v_old_ws, -COALESCE(v_old_bytes, 0));
    PERFORM public.add_workspace_storage(v_new_ws, COALESCE(v_new_bytes, 0));
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_workspace_storage_on_version_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_workspace_storage ON public.asset_versions;
CREATE TRIGGER trg_sync_workspace_storage
  AFTER INSERT OR UPDATE OF file_size_bytes, is_active_version, hls_manifest_url, asset_id OR DELETE
  ON public.asset_versions
  FOR EACH ROW EXECUTE FUNCTION public.sync_workspace_storage_on_version_change();

-- Files: moving to or from Trash, changing type, or moving workspace changes what each of the
-- file's versions counts for. One indexed read of that file's versions, not the workspace's.
CREATE OR REPLACE FUNCTION public.sync_workspace_storage_on_asset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_bytes bigint;
  v_new_bytes bigint;
BEGIN
  IF current_setting('cinespace.silo_commit', true) = 'on' THEN
    RETURN NULL;
  END IF;

  SELECT
    COALESCE(SUM(public.storage_bytes_of_version(av.file_size_bytes, av.is_active_version, av.hls_manifest_url, OLD.type, OLD.is_archived)), 0),
    COALESCE(SUM(public.storage_bytes_of_version(av.file_size_bytes, av.is_active_version, av.hls_manifest_url, NEW.type, NEW.is_archived)), 0)
  INTO v_old_bytes, v_new_bytes
  FROM public.asset_versions av
  WHERE av.asset_id = NEW.id;

  IF OLD.workspace_id IS NOT DISTINCT FROM NEW.workspace_id THEN
    PERFORM public.add_workspace_storage(NEW.workspace_id, v_new_bytes - v_old_bytes);
  ELSE
    PERFORM public.add_workspace_storage(OLD.workspace_id, -v_old_bytes);
    PERFORM public.add_workspace_storage(NEW.workspace_id, v_new_bytes);
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_workspace_storage_on_asset_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_workspace_storage_on_asset ON public.assets;
CREATE TRIGGER trg_sync_workspace_storage_on_asset
  AFTER UPDATE OF is_archived, workspace_id, type ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.sync_workspace_storage_on_asset_change();

-- Deleted files: their versions are deleted by the foreign key's cascade before this runs, so
-- recount the affected workspaces, once per statement (deleting 300 files is one recount).
CREATE OR REPLACE FUNCTION public.sync_workspace_storage_on_assets_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ws uuid;
BEGIN
  FOR ws IN SELECT DISTINCT workspace_id FROM deleted_assets WHERE workspace_id IS NOT NULL LOOP
    PERFORM public.recalculate_workspace_storage(ws);
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_workspace_storage_on_assets_deleted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_workspace_storage_on_assets_deleted ON public.assets;
CREATE TRIGGER trg_sync_workspace_storage_on_assets_deleted
  AFTER DELETE ON public.assets
  REFERENCING OLD TABLE AS deleted_assets
  FOR EACH STATEMENT EXECUTE FUNCTION public.sync_workspace_storage_on_assets_deleted();

-- Start every counter from an exact count, so the deltas build on a correct total.
DO $$
DECLARE
  ws record;
BEGIN
  FOR ws IN SELECT id FROM public.workspaces LOOP
    PERFORM public.recalculate_workspace_storage(ws.id);
  END LOOP;
END $$;
