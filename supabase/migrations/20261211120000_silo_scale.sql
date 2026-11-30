-- The Silo, for large projects: files are handed out in batches (an API answer has 1,000 rows at
-- most), each object remembers when its thaw was asked for and when to look next, and a commit
-- counts the workspace's storage once instead of once per file. Also: work pauses for suspended and
-- deleted workspaces, and jobs that need a person can be listed.
--
-- Needs 20261210120000. Apply it together with the app that uses it (the app works without both).
-- Safe to re-run. Undo: drop the functions and columns below, and re-run silo_claim from
-- 20261210120000 and recalculate_workspace_storage from 20261111120200.

ALTER TABLE public.silo_objects ADD COLUMN IF NOT EXISTS thaw_job_id uuid;
ALTER TABLE public.silo_objects ADD COLUMN IF NOT EXISTS check_after timestamptz;
COMMENT ON COLUMN public.silo_objects.thaw_job_id IS 'The restore job that asked AWS to thaw it.';
COMMENT ON COLUMN public.silo_objects.check_after IS 'When to look whether it has thawed.';

-- 1. The next files of a job's stage, at most p_limit.
--    store: not in Glacier yet. clean: original still there. thaw: not asked for (or no object).
--    copy: due for a look, then to be copied back. stream: a video without its streaming copy.
CREATE OR REPLACE FUNCTION public.silo_job_next(p_job uuid, p_stage text, p_limit integer)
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
  WHERE j.id = p_job AND CASE p_stage
    WHEN 'store' THEN (o.job_id = j.id AND o.state = 'stored') IS NOT TRUE
    WHEN 'clean' THEN o.job_id = j.id AND o.state = 'stored' AND o.source_deleted_at IS NULL
    WHEN 'thaw' THEN (o.copied_job_id = j.id) IS NOT TRUE AND (o.thaw_job_id = j.id) IS NOT TRUE
    WHEN 'copy' THEN (o.copied_job_id = j.id) IS NOT TRUE AND o.thaw_job_id = j.id
      AND (o.check_after IS NULL OR o.check_after <= now())
    WHEN 'stream' THEN o.job_id = j.id AND a.type <> 'photo_gallery' AND o.stream_uid IS NOT NULL
      AND v.hls_manifest_url IS NULL AND v.raw_file_url = o.source_url
    ELSE false END
  ORDER BY o.check_after NULLS FIRST, a.id, v.version_number
  LIMIT least(p_limit, 500)
$$;

-- How many files a restore still has to copy, and when the next one is due for a look.
CREATE OR REPLACE FUNCTION public.silo_job_wait(p_job uuid)
RETURNS TABLE (files_left integer, seconds integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::integer,
    COALESCE(greatest(5, least(3600, extract(epoch FROM min(o.check_after) - now()))), 5)::integer
  FROM public.silo_jobs j CROSS JOIN LATERAL public.silo_versions(j.delivery_id) v
  LEFT JOIN public.silo_objects o ON o.version_id = v.id AND o.job_id = j.id AND o.state = 'stored'
  WHERE j.id = p_job AND (o.copied_job_id = j.id) IS NOT TRUE
$$;

-- 2. Thawing
CREATE OR REPLACE FUNCTION public.silo_thaw_asked(p_job uuid, p_token uuid, p_objects uuid[], p_seconds integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.silo_hold(p_job, p_token);
  UPDATE public.silo_objects SET thaw_job_id = p_job, check_after = now() + make_interval(secs => p_seconds)
  WHERE id = ANY (p_objects) AND job_id = p_job AND state = 'stored';
  UPDATE public.silo_jobs SET attempts = 0 WHERE id = p_job;
END $$;

-- AWS says this object has thawed: look at it, and at its job, now.
CREATE OR REPLACE FUNCTION public.silo_wake_object(p_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_job uuid;
BEGIN
  UPDATE public.silo_objects SET check_after = now()
  WHERE archive_key = p_key AND state = 'stored' AND thaw_job_id = job_id RETURNING job_id INTO v_job;
  IF v_job IS NULL THEN RETURN false; END IF;
  UPDATE public.silo_jobs SET next_attempt_at = least(next_attempt_at, now()) WHERE id = v_job AND state = 'waiting';
  RETURN true;
END $$;

-- 3. Commits. The storage triggers count a whole workspace per row: thousands of times too often here.
CREATE OR REPLACE FUNCTION public.recalculate_workspace_storage(ws_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Set for one transaction by silo_commit, which counts once at the end.
  IF ws_id IS NULL OR current_setting('cinespace.silo_commit', true) = 'on' THEN
    RETURN;
  END IF;

  UPDATE public.workspaces w
  SET storage_used_bytes = COALESCE((
        SELECT SUM(av.file_size_bytes)
             + SUM(CASE WHEN a.type <> 'photo_gallery' AND av.hls_manifest_url IS NOT NULL
                        THEN ROUND(av.file_size_bytes * 0.35) ELSE 0 END)
        FROM public.assets a
        JOIN public.asset_versions av ON av.asset_id = a.id AND av.is_active_version = true
        WHERE a.workspace_id = ws_id AND a.is_archived = false
      ), 0),
      updated_at = now()
  WHERE w.id = ws_id;
END $$;
REVOKE ALL ON FUNCTION public.recalculate_workspace_storage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_workspace_storage(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.silo_commit(p_job uuid, p_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET statement_timeout = '120s' AS $$
DECLARE j public.silo_jobs;
BEGIN
  j := public.silo_hold(p_job, p_token);
  PERFORM set_config('cinespace.silo_commit', 'on', true);
  IF j.kind = 'archive' THEN PERFORM public.silo_archive_commit(p_job, p_token);
  ELSE PERFORM public.silo_restore_commit(p_job, p_token); END IF;
  PERFORM set_config('cinespace.silo_commit', 'off', true);
  PERFORM public.recalculate_workspace_storage(j.workspace_id);
END $$;

-- 4. Suspended and deleted workspaces wait where they are.
CREATE OR REPLACE FUNCTION public.silo_claim(p_lease_seconds integer)
RETURNS SETOF public.silo_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  SELECT j.id INTO v_id FROM public.silo_jobs j
  WHERE j.state IN ('queued', 'waiting', 'cleanup') AND j.next_attempt_at <= now() AND (j.lease_until IS NULL OR j.lease_until < now())
    AND NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = j.workspace_id
      AND (w.suspended_at IS NOT NULL OR w.deletion_requested_at IS NOT NULL))
  ORDER BY j.next_attempt_at FOR UPDATE OF j SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.silo_jobs SET attempts = attempts + 1, lease_token = gen_random_uuid(),
    lease_until = now() + make_interval(secs => p_lease_seconds) WHERE id = v_id RETURNING *;
END $$;

-- 5. What needs a person.
CREATE OR REPLACE FUNCTION public.silo_problems()
RETURNS TABLE (job_id uuid, workspace_id uuid, brand_name text, title text, kind text, problem text, since timestamptz, last_error text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT j.id, j.workspace_id, w.brand_name, COALESCE(d.title, 'Deleted project'), j.kind,
    CASE
      WHEN j.state = 'failed' THEN 'failed'
      WHEN j.kind = 'restore' AND j.state = 'waiting' AND j.thaw_requested_at < now() - interval '72 hours' THEN 'not thawed after 72 hours'
      WHEN j.attempts >= 5 THEN 'keeps failing'
      WHEN j.state = 'cleanup' THEN 'cleaning up for over a day'
      ELSE 'running for over 7 days' END,
    COALESCE(j.finished_at, j.thaw_requested_at, j.created_at), j.last_error
  FROM public.silo_jobs j JOIN public.workspaces w ON w.id = j.workspace_id LEFT JOIN public.deliveries d ON d.id = j.delivery_id
  WHERE w.suspended_at IS NULL AND w.deletion_requested_at IS NULL AND (
    (j.state = 'failed' AND j.finished_at > now() - interval '7 days')
    OR (j.state IN ('queued', 'waiting', 'cleanup') AND (
      j.attempts >= 5
      OR (j.kind = 'restore' AND j.state = 'waiting' AND j.thaw_requested_at < now() - interval '72 hours')
      OR (j.state = 'cleanup' AND j.created_at < now() - interval '5 days' AND j.attempts > 0)
      OR j.created_at < now() - interval '7 days')))
  ORDER BY 7
  LIMIT 100
$$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'silo\_%'
             AND p.proname NOT IN ('silo_locked', 'silo_locked_now') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
  END LOOP;
END $$;
