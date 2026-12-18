-- The Silo: deliveries archived in AWS Glacier, as a paid add-on.
--
-- The server moves files in jobs (core/services/silo.service.ts). Archiving uploads and verifies
-- every file first, then silo_archive_commit switches the whole delivery over in one transaction,
-- and only then are the originals deleted. Restoring works the same way round.
-- Members write none of this. silo_objects has no foreign keys on purpose: it must outlive the
-- delivery, file or version, so an object we pay for is never lost track of.
--
-- Needs 20261204120000 and 20261208120000. The Silo stays off until SILO_ENABLED=true and the AWS
-- settings are there, so the app works with and without this migration. Safe to re-run.
-- Undo: only while silo_objects is empty. Drop the silo_* triggers and functions, silo_jobs,
-- silo_objects, assets.in_silo and deliveries.silo_previous_status.

-- 1. Tables and columns
ALTER TABLE public.workspace_addons ADD COLUMN IF NOT EXISTS silo_tb integer NOT NULL DEFAULT 0 CHECK (silo_tb >= 0);
ALTER TABLE public.workspace_addons ADD COLUMN IF NOT EXISTS lapsed_at timestamptz;
ALTER TABLE public.workspace_addons DROP CONSTRAINT IF EXISTS workspace_addons_kind_check;
ALTER TABLE public.workspace_addons ADD CONSTRAINT workspace_addons_kind_check CHECK (kind IN ('storage', 'silo'));

-- Remembers when an add-on stopped counting, however often Stripe repeats itself.
CREATE OR REPLACE FUNCTION public.workspace_addon_lapse()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('active', 'trialing', 'past_due') THEN
    NEW.lapsed_at := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.lapsed_at := COALESCE(OLD.lapsed_at, now());
  ELSE
    NEW.lapsed_at := COALESCE(NEW.lapsed_at, now());
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.workspace_addon_lapse() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_workspace_addon_lapse ON public.workspace_addons;
CREATE TRIGGER trg_workspace_addon_lapse BEFORE INSERT OR UPDATE ON public.workspace_addons
  FOR EACH ROW EXECUTE FUNCTION public.workspace_addon_lapse();

ALTER TABLE public.assets ADD COLUMN IF NOT EXISTS in_silo boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.assets.in_silo IS
  'In The Silo: is_archived too (so listings and the quota skip it), but not in Trash. Server only.';
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS silo_previous_status text;
ALTER TABLE public.deliveries DROP CONSTRAINT IF EXISTS deliveries_silo_status_check;
ALTER TABLE public.deliveries ADD CONSTRAINT deliveries_silo_status_check
  CHECK (silo_status IN ('archiving', 'archived', 'restoring', 'restored'));

CREATE TABLE IF NOT EXISTS public.silo_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('archive', 'restore')),
  -- queued -> (waiting: thawing) -> cleanup -> done; or failed.
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'waiting', 'cleanup', 'done', 'failed')),
  bytes bigint NOT NULL DEFAULT 0,
  -- What a restore puts back into active storage, streaming copies included.
  active_bytes bigint NOT NULL DEFAULT 0,
  requested_by uuid,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  -- What the studio is shown, in plain words.
  message text,
  thaw_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS silo_jobs_one_live ON public.silo_jobs (delivery_id)
  WHERE state IN ('queued', 'waiting', 'cleanup');
CREATE INDEX IF NOT EXISTS silo_jobs_due ON public.silo_jobs (next_attempt_at) WHERE state IN ('queued', 'waiting', 'cleanup');
CREATE INDEX IF NOT EXISTS silo_jobs_workspace ON public.silo_jobs (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS public.silo_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  version_id uuid NOT NULL,
  -- The job it last belonged to.
  job_id uuid NOT NULL,
  archive_key text NOT NULL UNIQUE,
  storage_class text,
  bytes bigint NOT NULL CHECK (bytes >= 0),
  sha256 text,
  content_type text,
  -- Where the file was, so a restore puts it back there.
  source_url text NOT NULL,
  stream_uid text,
  thumbnail_url text,
  state text NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading', 'stored', 'deleting', 'deleted')),
  source_deleted_at timestamptz,
  copied_job_id uuid,
  restored_at timestamptz,
  orphaned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  stored_at timestamptz,
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS silo_objects_workspace ON public.silo_objects (workspace_id) WHERE state <> 'deleted';
CREATE INDEX IF NOT EXISTS silo_objects_delivery ON public.silo_objects (delivery_id);
CREATE INDEX IF NOT EXISTS silo_objects_version ON public.silo_objects (version_id);
CREATE INDEX IF NOT EXISTS silo_objects_job ON public.silo_objects (job_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['silo_jobs', 'silo_objects'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', t);
    IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.%I', t);
      EXECUTE format('CREATE POLICY "Two-factor sign-in finished" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
        'USING ((SELECT public.two_factor_satisfied())) WITH CHECK ((SELECT public.two_factor_satisfied()))', t);
    END IF;
  END LOOP;
END $$;

-- 2. An archived delivery doesn't change.
CREATE OR REPLACE FUNCTION public.silo_locked(p_delivery uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT d.silo_status IN ('archiving', 'archived', 'restoring')
                   FROM public.deliveries d WHERE d.id = p_delivery), false)
$$;
REVOKE ALL ON FUNCTION public.silo_locked(uuid) FROM PUBLIC, anon;
-- Triggers below run as the member.
GRANT EXECUTE ON FUNCTION public.silo_locked(uuid) TO authenticated, service_role;

-- The same for something being added: waits for an archive that is just starting, then looks.
CREATE OR REPLACE FUNCTION public.silo_locked_now(p_delivery uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.deliveries WHERE id = p_delivery FOR KEY SHARE;
  RETURN public.silo_locked(p_delivery);
END $$;
REVOKE ALL ON FUNCTION public.silo_locked_now(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.silo_locked_now(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_silo_delivery()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF OLD.silo_status IN ('archiving', 'archived', 'restoring')
       AND (TG_OP = 'DELETE' OR NEW.status IS DISTINCT FROM OLD.status) THEN
      RAISE EXCEPTION 'delivery_in_silo' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.silo_previous_status IS DISTINCT FROM OLD.silo_previous_status THEN
      RAISE EXCEPTION 'deliveries.silo_previous_status can''t be changed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
REVOKE ALL ON FUNCTION public.guard_silo_delivery() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_silo_delivery ON public.deliveries;
CREATE TRIGGER trg_guard_silo_delivery BEFORE UPDATE OR DELETE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.guard_silo_delivery();

CREATE OR REPLACE FUNCTION public.guard_silo_asset()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Nothing joins a delivery on its way to The Silo, whoever adds it: it would be left out.
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.delivery_id IS DISTINCT FROM OLD.delivery_id) THEN
    IF NEW.delivery_id IS NOT NULL AND public.silo_locked_now(NEW.delivery_id) THEN
      RAISE EXCEPTION 'delivery_in_silo' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.in_silo THEN RAISE EXCEPTION 'assets.in_silo is set by the server' USING ERRCODE = '42501'; END IF;
    ELSE
      IF TG_OP = 'UPDATE' AND NEW.in_silo IS DISTINCT FROM OLD.in_silo THEN
        RAISE EXCEPTION 'assets.in_silo is set by the server' USING ERRCODE = '42501';
      END IF;
      IF (OLD.in_silo OR (OLD.delivery_id IS NOT NULL AND public.silo_locked(OLD.delivery_id) AND NOT OLD.is_archived))
         AND (TG_OP = 'DELETE' OR NEW.is_archived IS DISTINCT FROM OLD.is_archived
              OR NEW.delivery_id IS DISTINCT FROM OLD.delivery_id) THEN
        RAISE EXCEPTION 'delivery_in_silo' USING ERRCODE = 'P0001';
      END IF;
      -- Out of Trash into a delivery that is in The Silo.
      IF TG_OP = 'UPDATE' AND OLD.is_archived AND NOT NEW.is_archived
         AND NEW.delivery_id IS NOT NULL AND public.silo_locked(NEW.delivery_id) THEN
        RAISE EXCEPTION 'delivery_in_silo' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
REVOKE ALL ON FUNCTION public.guard_silo_asset() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_silo_asset ON public.assets;
CREATE TRIGGER trg_guard_silo_asset BEFORE INSERT OR UPDATE OR DELETE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_silo_asset();

CREATE OR REPLACE FUNCTION public.guard_silo_version()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE a record;
BEGIN
  IF TG_OP <> 'INSERT' AND current_user NOT IN ('authenticated', 'anon') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  SELECT x.delivery_id, x.in_silo, x.is_archived INTO a FROM public.assets x
  WHERE x.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.asset_id ELSE NEW.asset_id END;
  -- Waits for an archive that is just starting; it holds the delivery's row.
  IF TG_OP = 'INSERT' AND a.delivery_id IS NOT NULL THEN
    PERFORM public.silo_locked_now(a.delivery_id);
  END IF;
  IF a.in_silo OR (a.delivery_id IS NOT NULL AND public.silo_locked(a.delivery_id) AND (TG_OP = 'INSERT' OR NOT a.is_archived)) THEN
    RAISE EXCEPTION 'delivery_in_silo' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
REVOKE ALL ON FUNCTION public.guard_silo_version() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_silo_version ON public.asset_versions;
CREATE TRIGGER trg_guard_silo_version BEFORE INSERT OR UPDATE OR DELETE ON public.asset_versions
  FOR EACH ROW EXECUTE FUNCTION public.guard_silo_version();

-- 3. What a workspace bought and used. silo_tb in workspace_features is an admin's grant, and is
--    the total. Restores count for a rolling year. For 90 days after the add-on ends nothing can be
--    archived, but what's there can still be restored within the old allowance.
CREATE OR REPLACE FUNCTION public.silo_usage(p_workspace uuid)
RETURNS TABLE (capacity_bytes bigint, used_bytes bigint, reserved_bytes bigint, allowance_bytes bigint,
               restored_bytes bigint, lapsed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH tb AS (
    SELECT COALESCE(
        (SELECT (f.features ->> 'silo_tb')::bigint FROM public.workspace_features f WHERE f.workspace_id = p_workspace),
        (SELECT sum(a.silo_tb) FROM public.workspace_addons a
         WHERE a.workspace_id = p_workspace AND a.status IN ('active', 'trialing', 'past_due')), 0) AS now_tb,
      COALESCE((SELECT max(a.silo_tb) FROM public.workspace_addons a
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

-- 4. Starting. Both lock the workspace, so two requests are counted one after the other.
CREATE OR REPLACE FUNCTION public.silo_versions(p_delivery uuid)
RETURNS SETOF public.asset_versions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.* FROM public.asset_versions v JOIN public.assets a ON a.id = v.asset_id
  WHERE a.delivery_id = p_delivery AND (NOT a.is_archived OR a.in_silo)
    AND v.transcoding_status IS DISTINCT FROM 'failed' AND v.transcoding_status IS DISTINCT FROM 'pending'
$$;

-- What stands in the way, and how much would move. Changes nothing.
CREATE OR REPLACE FUNCTION public.silo_precheck(p_delivery uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d record; u record; v_bytes bigint; v_files integer; v_space bigint;
  v_blockers jsonb := '[]'::jsonb; v_n integer;
BEGIN
  SELECT * INTO d FROM public.deliveries WHERE id = p_delivery;
  IF NOT FOUND THEN RETURN jsonb_build_object('blockers', jsonb_build_array(jsonb_build_object('code', 'not_found'))); END IF;
  IF d.silo_status IN ('archiving', 'archived', 'restoring') OR d.status = 'archived'
     OR EXISTS (SELECT 1 FROM public.silo_jobs j WHERE j.delivery_id = p_delivery AND j.state IN ('queued', 'waiting', 'cleanup')) THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'busy');
  END IF;
  IF d.is_recovery THEN v_blockers := v_blockers || jsonb_build_object('code', 'recovery'); END IF;

  SELECT COALESCE(sum(v.file_size_bytes), 0), count(*) INTO v_bytes, v_files FROM public.silo_versions(p_delivery) v;
  IF v_files = 0 THEN v_blockers := v_blockers || jsonb_build_object('code', 'empty'); END IF;

  -- An upload under way, or a file whose streaming copy is still being made.
  SELECT count(*) INTO v_n FROM public.asset_versions v JOIN public.assets a ON a.id = v.asset_id
  WHERE a.delivery_id = p_delivery AND NOT a.is_archived
    AND ((v.transcoding_status = 'pending' AND v.created_at > now() - interval '24 hours')
      OR v.transcoding_status = 'processing');
  IF v_n > 0 THEN v_blockers := v_blockers || jsonb_build_object('code', 'uploading', 'count', v_n); END IF;

  -- Only an object under this delivery's own prefix is ever copied and deleted.
  SELECT count(*) INTO v_n FROM public.silo_versions(p_delivery) v
  WHERE COALESCE(v.raw_file_url, '') NOT LIKE 'private/workspaces/' || d.workspace_id || '/deliveries/%'
    AND COALESCE(v.raw_file_url, '') NOT LIKE 'workspaces/' || d.workspace_id || '/deliveries/%';
  IF v_n > 0 THEN v_blockers := v_blockers || jsonb_build_object('code', 'no_master', 'count', v_n); END IF;

  -- Two versions on one stored object: deleting one's original would take the other's.
  IF EXISTS (SELECT 1 FROM public.silo_versions(p_delivery) v JOIN public.asset_versions o
             ON o.raw_file_url = v.raw_file_url AND o.id <> v.id) THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'shared');
  END IF;

  SELECT count(*) INTO v_n FROM public.project_assets pa JOIN public.assets a ON a.id = pa.asset_id
  WHERE a.delivery_id = p_delivery AND NOT a.is_archived;
  IF v_n > 0 THEN v_blockers := v_blockers || jsonb_build_object('code', 'portfolio', 'count', v_n); END IF;

  SELECT * INTO u FROM public.silo_usage(d.workspace_id);
  v_space := u.capacity_bytes - u.used_bytes - u.reserved_bytes;
  -- A copy kept from an earlier restore counts already. Whether it can be reused is known later.
  v_space := v_space + COALESCE((SELECT sum(o.bytes) FROM public.silo_objects o
    JOIN public.silo_versions(p_delivery) v ON v.id = o.version_id WHERE o.state = 'stored'), 0);
  IF u.capacity_bytes = 0 THEN v_blockers := v_blockers || jsonb_build_object('code', 'no_capacity');
  ELSIF v_bytes > v_space THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'capacity', 'free', greatest(0, v_space));
  END IF;
  RETURN jsonb_build_object('blockers', v_blockers, 'bytes', v_bytes, 'files', v_files);
END $$;

CREATE OR REPLACE FUNCTION public.silo_start_archive(p_delivery uuid, p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ws uuid; v_check jsonb; v_job uuid;
BEGIN
  SELECT workspace_id INTO v_ws FROM public.deliveries WHERE id = p_delivery;
  PERFORM 1 FROM public.workspaces WHERE id = v_ws FOR NO KEY UPDATE;
  PERFORM 1 FROM public.deliveries WHERE id = p_delivery FOR UPDATE;
  -- Whoever adds a version holds its asset's row, so it's either seen below or refused afterwards.
  PERFORM 1 FROM public.assets WHERE delivery_id = p_delivery FOR UPDATE;
  v_check := public.silo_precheck(p_delivery);
  IF jsonb_array_length(v_check -> 'blockers') > 0 THEN RETURN v_check; END IF;
  INSERT INTO public.silo_jobs (workspace_id, delivery_id, kind, bytes, requested_by)
  VALUES (v_ws, p_delivery, 'archive', (v_check ->> 'bytes')::bigint, p_user) RETURNING id INTO v_job;
  UPDATE public.deliveries SET silo_previous_status = status, silo_status = 'archiving', updated_at = now()
  WHERE id = p_delivery;
  RETURN v_check || jsonb_build_object('job_id', v_job);
END $$;

-- p_storage_max: the workspace's active storage in bytes, which the app works out.
CREATE OR REPLACE FUNCTION public.silo_start_restore(p_delivery uuid, p_user uuid, p_storage_max bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d record; u record; v_bytes bigint; v_active bigint; v_used bigint; v_coming bigint; v_job uuid; v_missing integer;
BEGIN
  SELECT * INTO d FROM public.deliveries WHERE id = p_delivery;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  SELECT storage_used_bytes INTO v_used FROM public.workspaces WHERE id = d.workspace_id FOR NO KEY UPDATE;
  SELECT * INTO d FROM public.deliveries WHERE id = p_delivery FOR UPDATE;
  IF d.silo_status IS DISTINCT FROM 'archived'
     OR EXISTS (SELECT 1 FROM public.silo_jobs j WHERE j.delivery_id = p_delivery AND j.state IN ('queued', 'waiting', 'cleanup')) THEN
    RETURN jsonb_build_object('error', 'busy');
  END IF;

  SELECT COALESCE(sum(o.bytes), 0),
         COALESCE(sum(CASE WHEN v.is_active_version
           THEN o.bytes + CASE WHEN a.type <> 'photo_gallery' THEN round(o.bytes * 0.35) ELSE 0 END ELSE 0 END), 0),
         count(*) FILTER (WHERE o.id IS NULL)
    INTO v_bytes, v_active, v_missing
  FROM public.silo_versions(p_delivery) v JOIN public.assets a ON a.id = v.asset_id AND a.in_silo
  LEFT JOIN public.silo_objects o ON o.version_id = v.id AND o.state = 'stored' AND v.raw_file_url = 'silo://' || o.archive_key;
  IF v_missing > 0 OR v_bytes = 0 THEN RETURN jsonb_build_object('error', 'missing', 'count', v_missing); END IF;

  SELECT * INTO u FROM public.silo_usage(d.workspace_id);
  IF u.allowance_bytes = 0 THEN RETURN jsonb_build_object('error', 'locked'); END IF;
  IF u.restored_bytes + v_bytes > u.allowance_bytes THEN
    RETURN jsonb_build_object('error', 'allowance', 'bytes', v_bytes, 'left', greatest(0, u.allowance_bytes - u.restored_bytes));
  END IF;
  SELECT COALESCE(sum(j.active_bytes), 0) INTO v_coming FROM public.silo_jobs j
  WHERE j.workspace_id = d.workspace_id AND j.kind = 'restore' AND j.state IN ('queued', 'waiting');
  IF v_used + v_coming + v_active > p_storage_max THEN
    RETURN jsonb_build_object('error', 'storage', 'needed', v_used + v_coming + v_active - p_storage_max);
  END IF;

  INSERT INTO public.silo_jobs (workspace_id, delivery_id, kind, bytes, active_bytes, requested_by)
  VALUES (d.workspace_id, p_delivery, 'restore', v_bytes, v_active, p_user) RETURNING id INTO v_job;
  UPDATE public.silo_objects o SET job_id = v_job, copied_job_id = NULL, restored_at = NULL
  FROM public.silo_versions(p_delivery) v
  WHERE o.version_id = v.id AND o.state = 'stored' AND v.raw_file_url = 'silo://' || o.archive_key;
  UPDATE public.deliveries SET silo_status = 'restoring', silo_restore_requested_at = now(), silo_restore_tier = 'Bulk',
    updated_at = now() WHERE id = p_delivery;
  RETURN jsonb_build_object('job_id', v_job, 'bytes', v_bytes);
END $$;

-- 5. Running. A worker holds a job by a lease; every step checks the lease is still its own.
CREATE OR REPLACE FUNCTION public.silo_claim(p_lease_seconds integer)
RETURNS SETOF public.silo_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.silo_jobs
  WHERE state IN ('queued', 'waiting', 'cleanup') AND next_attempt_at <= now() AND (lease_until IS NULL OR lease_until < now())
  ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.silo_jobs SET attempts = attempts + 1, lease_token = gen_random_uuid(),
    lease_until = now() + make_interval(secs => p_lease_seconds) WHERE id = v_id RETURNING *;
END $$;

CREATE OR REPLACE FUNCTION public.silo_hold(p_job uuid, p_token uuid)
RETURNS public.silo_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.silo_jobs;
BEGIN
  UPDATE public.silo_jobs SET lease_until = now() + interval '20 minutes'
  WHERE id = p_job AND lease_token = p_token AND lease_until > now() AND state IN ('queued', 'waiting', 'cleanup')
  RETURNING * INTO j;
  IF j.id IS NULL THEN RAISE EXCEPTION 'silo_lease_lost' USING ERRCODE = 'P0001'; END IF;
  RETURN j;
END $$;

-- Lets go of a job, to be picked up again at p_seconds from now.
CREATE OR REPLACE FUNCTION public.silo_release(p_job uuid, p_token uuid, p_state text, p_seconds integer,
  p_error text, p_message text, p_progress boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.silo_jobs SET state = COALESCE(p_state, state), next_attempt_at = now() + make_interval(secs => p_seconds),
    lease_token = NULL, lease_until = NULL, last_error = p_error, message = p_message,
    attempts = CASE WHEN p_progress THEN 0 ELSE attempts END,
    thaw_requested_at = CASE WHEN p_state = 'waiting' THEN COALESCE(thaw_requested_at, now()) ELSE thaw_requested_at END,
    finished_at = CASE WHEN p_state = 'done' THEN now() ELSE finished_at END
  WHERE id = p_job;
END $$;

-- A job's files: every version of its delivery, with its object when there is one.
CREATE OR REPLACE FUNCTION public.silo_job_files(p_job uuid)
RETURNS TABLE (version_id uuid, asset_id uuid, title text, asset_type text, version_number integer, raw_file_url text,
  hls_manifest_url text, file_size_bytes bigint, object_id uuid, object_job uuid, archive_key text, object_state text,
  object_bytes bigint, sha256 text, content_type text, source_url text, stream_uid text, copied boolean, source_deleted boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.id, v.asset_id, a.title, a.type::text, v.version_number::integer, v.raw_file_url, v.hls_manifest_url,
    v.file_size_bytes::bigint, o.id, o.job_id, o.archive_key, o.state, o.bytes, o.sha256, o.content_type, o.source_url,
    o.stream_uid, COALESCE(o.copied_job_id = j.id, false), o.source_deleted_at IS NOT NULL
  FROM public.silo_jobs j
  CROSS JOIN LATERAL public.silo_versions(j.delivery_id) v
  JOIN public.assets a ON a.id = v.asset_id
  LEFT JOIN LATERAL (
    SELECT * FROM public.silo_objects x WHERE x.version_id = v.id AND x.state IN ('uploading', 'stored')
    ORDER BY (x.job_id = j.id) DESC, (x.state = 'stored') DESC, x.created_at DESC LIMIT 1
  ) o ON true
  WHERE j.id = p_job
  ORDER BY a.id, v.version_number
$$;

-- Recorded before the upload starts, so even a crash leaves a trace of the object.
CREATE OR REPLACE FUNCTION public.silo_object_begin(p_job uuid, p_token uuid, p_version uuid, p_key text, p_bytes bigint, p_content_type text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.silo_jobs; v_id uuid; v_space bigint;
BEGIN
  j := public.silo_hold(p_job, p_token);
  UPDATE public.silo_objects SET state = 'deleting' WHERE job_id = p_job AND version_id = p_version AND state = 'uploading';
  PERFORM 1 FROM public.workspaces WHERE id = j.workspace_id FOR NO KEY UPDATE;
  SELECT u.capacity_bytes - u.used_bytes INTO v_space FROM public.silo_usage(j.workspace_id) u;
  -- The copy being replaced goes after the commit.
  v_space := v_space + COALESCE((SELECT sum(o.bytes) FROM public.silo_objects o
    WHERE o.version_id = p_version AND o.state = 'stored' AND o.job_id <> p_job), 0);
  IF p_bytes > v_space THEN RAISE EXCEPTION 'silo_capacity' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.silo_objects (workspace_id, delivery_id, asset_id, version_id, job_id, archive_key, bytes, content_type,
    source_url, stream_uid, thumbnail_url)
  SELECT j.workspace_id, j.delivery_id, v.asset_id, v.id, p_job, p_key, p_bytes, p_content_type, v.raw_file_url,
    substring(v.hls_manifest_url from '([a-f0-9]{32})'), v.thumbnail_url
  FROM public.silo_versions(j.delivery_id) v WHERE v.id = p_version RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'silo_version_gone' USING ERRCODE = 'P0001'; END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.silo_object_stored(p_job uuid, p_token uuid, p_object uuid, p_sha256 text, p_class text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.silo_objects SET state = 'stored', sha256 = p_sha256, storage_class = p_class, stored_at = now()
  WHERE id = p_object AND job_id = p_job AND state = 'uploading';
  IF NOT FOUND THEN RAISE EXCEPTION 'silo_object_gone' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.silo_jobs SET attempts = 0 WHERE id = p_job;
END $$;

-- Re-archiving: the copy kept from before holds exactly this file.
CREATE OR REPLACE FUNCTION public.silo_object_reuse(p_job uuid, p_token uuid, p_object uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.silo_objects o SET job_id = p_job, restored_at = NULL, orphaned_at = NULL, source_deleted_at = NULL,
    source_url = v.raw_file_url, stream_uid = substring(v.hls_manifest_url from '([a-f0-9]{32})'), thumbnail_url = v.thumbnail_url
  FROM public.asset_versions v
  WHERE o.id = p_object AND o.state = 'stored' AND v.id = o.version_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'silo_object_gone' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.silo_jobs SET attempts = 0 WHERE id = p_job;
END $$;

-- Every file is stored and verified: the delivery moves over, all of it or none.
CREATE OR REPLACE FUNCTION public.silo_archive_commit(p_job uuid, p_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.silo_jobs; v_missing integer;
BEGIN
  j := public.silo_hold(p_job, p_token);
  IF j.kind <> 'archive' OR j.state <> 'queued' THEN RAISE EXCEPTION 'silo_wrong_state' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM public.deliveries WHERE id = j.delivery_id AND silo_status = 'archiving' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'silo_wrong_state' USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) INTO v_missing FROM public.silo_versions(j.delivery_id) v
  WHERE NOT EXISTS (SELECT 1 FROM public.silo_objects o WHERE o.version_id = v.id AND o.job_id = p_job
    AND o.state = 'stored' AND o.sha256 IS NOT NULL AND o.source_url = v.raw_file_url);
  IF v_missing > 0 THEN RAISE EXCEPTION 'silo_incomplete' USING ERRCODE = 'P0001'; END IF;

  -- Older copies of these versions are no longer needed.
  UPDATE public.silo_objects x SET state = 'deleting' FROM public.silo_objects o
  WHERE o.job_id = p_job AND o.state = 'stored' AND x.version_id = o.version_id AND x.id <> o.id AND x.state IN ('uploading', 'stored');
  UPDATE public.asset_versions v SET silo_archive_key = o.archive_key, silo_storage_class = o.storage_class,
    raw_file_url = 'silo://' || o.archive_key, hls_manifest_url = NULL,
    -- A poster that is the file itself, or comes from the streaming copy, goes with it.
    thumbnail_url = CASE WHEN v.thumbnail_url = o.source_url
      OR (o.stream_uid IS NOT NULL AND v.thumbnail_url LIKE '%' || o.stream_uid || '%') THEN NULL ELSE v.thumbnail_url END
  FROM public.silo_objects o WHERE o.job_id = p_job AND o.state = 'stored' AND v.id = o.version_id;
  UPDATE public.assets SET in_silo = true, is_archived = true
  WHERE id IN (SELECT asset_id FROM public.silo_objects WHERE job_id = p_job AND state = 'stored');
  UPDATE public.deliveries SET status = 'archived', silo_status = 'archived', silo_archived_at = now(), silo_restored_at = NULL,
    silo_metadata = jsonb_build_object('bytes', (SELECT sum(bytes) FROM public.silo_objects WHERE job_id = p_job AND state = 'stored'),
      'files', (SELECT count(*) FROM public.silo_objects WHERE job_id = p_job AND state = 'stored'), 'archivedByUserId', j.requested_by),
    updated_at = now()
  WHERE id = j.delivery_id;
  UPDATE public.silo_jobs SET state = 'cleanup', attempts = 0, message = NULL WHERE id = p_job;
END $$;

CREATE OR REPLACE FUNCTION public.silo_source_deleted(p_job uuid, p_token uuid, p_object uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.silo_objects SET source_deleted_at = now() WHERE id = p_object AND job_id = p_job;
  UPDATE public.silo_jobs SET attempts = 0 WHERE id = p_job;
END $$;

CREATE OR REPLACE FUNCTION public.silo_object_copied(p_job uuid, p_token uuid, p_object uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.silo_objects SET copied_job_id = p_job WHERE id = p_object AND job_id = p_job AND state = 'stored';
  UPDATE public.silo_jobs SET attempts = 0 WHERE id = p_job;
END $$;

-- Every file is back in active storage and verified. Raises room_limit_reached when the plan has
-- no room left; nothing has changed then.
CREATE OR REPLACE FUNCTION public.silo_restore_commit(p_job uuid, p_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.silo_jobs; v_missing integer;
BEGIN
  j := public.silo_hold(p_job, p_token);
  IF j.kind <> 'restore' OR j.state NOT IN ('queued', 'waiting') THEN RAISE EXCEPTION 'silo_wrong_state' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM public.deliveries WHERE id = j.delivery_id AND silo_status = 'restoring' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'silo_wrong_state' USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) INTO v_missing FROM public.silo_versions(j.delivery_id) v
  WHERE NOT EXISTS (SELECT 1 FROM public.silo_objects o WHERE o.version_id = v.id AND o.job_id = p_job
    AND o.state = 'stored' AND o.copied_job_id = p_job);
  IF v_missing > 0 THEN RAISE EXCEPTION 'silo_incomplete' USING ERRCODE = 'P0001'; END IF;

  UPDATE public.asset_versions v SET raw_file_url = o.source_url, silo_archive_key = NULL,
    thumbnail_url = CASE WHEN o.thumbnail_url = o.source_url THEN o.source_url ELSE v.thumbnail_url END
  FROM public.silo_objects o WHERE o.job_id = p_job AND o.state = 'stored' AND v.id = o.version_id;
  UPDATE public.assets SET in_silo = false, is_archived = false
  WHERE id IN (SELECT asset_id FROM public.silo_objects WHERE job_id = p_job AND state = 'stored');
  -- The delivery is unlocked in the same update, with the status it had.
  UPDATE public.deliveries SET status = COALESCE(silo_previous_status, 'draft'), silo_status = 'restored', silo_restored_at = now(),
    silo_previous_status = NULL, updated_at = now()
  WHERE id = j.delivery_id;
  UPDATE public.silo_objects SET restored_at = now() WHERE job_id = p_job AND state = 'stored';
  UPDATE public.silo_jobs SET state = 'cleanup', attempts = 0, message = NULL WHERE id = p_job;
END $$;

CREATE OR REPLACE FUNCTION public.silo_stream_made(p_job uuid, p_token uuid, p_version uuid, p_source text, p_hls text, p_thumbnail text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.asset_versions SET hls_manifest_url = p_hls, thumbnail_url = COALESCE(thumbnail_url, p_thumbnail),
    transcoding_status = 'processing'
  WHERE id = p_version AND raw_file_url = p_source AND hls_manifest_url IS NULL;
  RETURN FOUND;
END $$;

-- Gives up before the commit. Nothing was moved, so the delivery goes back to what it was.
CREATE OR REPLACE FUNCTION public.silo_fail(p_job uuid, p_token uuid, p_error text, p_message text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.silo_jobs;
BEGIN
  j := public.silo_hold(p_job, p_token);
  IF j.state = 'cleanup' THEN RAISE EXCEPTION 'silo_wrong_state' USING ERRCODE = 'P0001'; END IF;
  IF j.kind = 'archive' THEN
    -- A copy taken over from an earlier archive is still that version's copy.
    UPDATE public.silo_objects SET state = 'deleting' WHERE job_id = p_job AND state = 'uploading';
    UPDATE public.silo_objects SET restored_at = COALESCE(restored_at, now()) WHERE job_id = p_job AND state = 'stored';
    UPDATE public.deliveries SET silo_status = NULL, silo_previous_status = NULL, updated_at = now()
    WHERE id = j.delivery_id AND silo_status = 'archiving';
  ELSE
    UPDATE public.deliveries SET silo_status = 'archived', updated_at = now()
    WHERE id = j.delivery_id AND silo_status = 'restoring';
  END IF;
  UPDATE public.silo_jobs SET state = 'failed', last_error = p_error, message = p_message, lease_token = NULL, lease_until = NULL,
    finished_at = now() WHERE id = p_job;
END $$;

-- AWS says something thawed: look now rather than in an hour.
CREATE OR REPLACE FUNCTION public.silo_wake(p_delivery uuid, p_workspace uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.silo_jobs SET next_attempt_at = now()
  WHERE delivery_id = p_delivery AND workspace_id = p_workspace AND kind = 'restore' AND state = 'waiting';
  RETURN FOUND;
END $$;

-- 6. Deleting. Only objects marked 'deleting' are ever removed from Glacier.
--    Kept: 180 days after a restore (Glacier's minimum charge), 30 days once the file itself is gone.
CREATE OR REPLACE FUNCTION public.silo_sweep(p_limit integer)
RETURNS TABLE (id uuid, archive_key text, workspace_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Never an object a live version points at.
  UPDATE public.silo_objects o SET state = 'deleting'
  WHERE o.state = 'stored' AND o.restored_at < now() - interval '180 days'
    AND NOT EXISTS (SELECT 1 FROM public.silo_jobs j WHERE j.delivery_id = o.delivery_id AND j.state IN ('queued', 'waiting', 'cleanup'))
    AND NOT EXISTS (SELECT 1 FROM public.asset_versions v WHERE v.raw_file_url = 'silo://' || o.archive_key);
  UPDATE public.silo_objects o SET orphaned_at = now()
  WHERE o.state = 'stored' AND o.orphaned_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.asset_versions v WHERE v.id = o.version_id);
  UPDATE public.silo_objects o SET state = 'deleting'
  WHERE o.state = 'stored' AND o.orphaned_at < now() - interval '30 days'
    AND NOT EXISTS (SELECT 1 FROM public.asset_versions v WHERE v.id = o.version_id);
  RETURN QUERY SELECT o.id, o.archive_key, o.workspace_id FROM public.silo_objects o
  WHERE o.state = 'deleting' ORDER BY o.created_at LIMIT p_limit;
END $$;

CREATE OR REPLACE FUNCTION public.silo_object_deleted(p_object uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.silo_objects SET state = 'deleted', deleted_at = now() WHERE id = p_object AND state = 'deleting'
$$;

-- For good, after a typed confirmation. The caller has checked the role.
CREATE OR REPLACE FUNCTION public.silo_delete_delivery(p_delivery uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.deliveries WHERE id = p_delivery AND silo_status = 'archived' FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.silo_jobs WHERE delivery_id = p_delivery AND state IN ('queued', 'waiting', 'cleanup')) THEN
    RETURN false;
  END IF;
  UPDATE public.silo_objects SET state = 'deleting' WHERE delivery_id = p_delivery AND state IN ('uploading', 'stored');
  -- Files of it that were in Trash before stay there.
  UPDATE public.assets SET delivery_id = NULL WHERE delivery_id = p_delivery AND NOT in_silo;
  DELETE FROM public.assets WHERE delivery_id = p_delivery AND in_silo;
  DELETE FROM public.deliveries WHERE id = p_delivery;
  RETURN true;
END $$;

-- A workspace being erased: everything it has in Glacier.
CREATE OR REPLACE FUNCTION public.silo_erase_workspace(p_workspace uuid, p_limit integer)
RETURNS TABLE (id uuid, archive_key text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = p_workspace AND w.deletion_requested_at IS NOT NULL) THEN
    RAISE EXCEPTION 'workspace_not_deleted' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.silo_jobs j SET state = 'failed', last_error = 'workspace erased', finished_at = now()
  WHERE j.workspace_id = p_workspace AND j.state IN ('queued', 'waiting', 'cleanup');
  UPDATE public.silo_objects o SET state = 'deleting' WHERE o.workspace_id = p_workspace AND o.state IN ('uploading', 'stored');
  RETURN QUERY SELECT o.id, o.archive_key FROM public.silo_objects o
  WHERE o.workspace_id = p_workspace AND o.state = 'deleting' LIMIT p_limit;
END $$;

-- 7. Reading
CREATE OR REPLACE FUNCTION public.silo_list(p_workspace uuid)
RETURNS TABLE (delivery_id uuid, title text, silo_status text, archived_at timestamptz, bytes bigint, files integer,
  job_kind text, job_state text, job_message text, job_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.id, d.title, d.silo_status, d.silo_archived_at,
    COALESCE((SELECT sum(o.bytes) FROM public.silo_objects o WHERE o.delivery_id = d.id AND o.state = 'stored'), j.bytes, 0)::bigint,
    (SELECT count(*) FROM public.silo_objects o WHERE o.delivery_id = d.id AND o.state = 'stored')::integer,
    j.kind, j.state, j.message, j.created_at
  FROM public.deliveries d
  LEFT JOIN LATERAL (SELECT * FROM public.silo_jobs x WHERE x.delivery_id = d.id ORDER BY x.created_at DESC LIMIT 1) j ON true
  WHERE d.workspace_id = p_workspace AND (d.silo_status IN ('archiving', 'archived', 'restoring') OR j.state = 'failed')
  ORDER BY COALESCE(d.silo_archived_at, j.created_at) DESC
$$;

-- Every workspace with something in The Silo or an add-on, for the admin page and the lapse emails.
CREATE OR REPLACE FUNCTION public.silo_overview()
RETURNS TABLE (workspace_id uuid, brand_name text, slug text, capacity_bytes bigint, used_bytes bigint, restored_bytes bigint,
  lapsed_at timestamptz, live_jobs integer, failed_jobs integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT w.id, w.brand_name, w.slug, u.capacity_bytes, u.used_bytes, u.restored_bytes, u.lapsed_at,
    (SELECT count(*) FROM public.silo_jobs j WHERE j.workspace_id = w.id AND j.state IN ('queued', 'waiting', 'cleanup'))::integer,
    (SELECT count(*) FROM public.silo_jobs j WHERE j.workspace_id = w.id AND j.state = 'failed' AND j.created_at > now() - interval '30 days')::integer
  FROM public.workspaces w CROSS JOIN LATERAL public.silo_usage(w.id) u
  WHERE u.capacity_bytes > 0 OR u.used_bytes > 0
  ORDER BY u.used_bytes DESC
$$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'silo\_%' AND p.proname NOT IN ('silo_locked', 'silo_locked_now') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
  END LOOP;
END $$;
