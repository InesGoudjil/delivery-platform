-- Looking after The Silo: who archived, restored or deleted what; a daily comparison of the archive
-- bucket with this database; and the covers and thumbnails a deleted project leaves in active storage.
-- Needs 20261210120000 to 20261212120000. Safe to re-run.
-- Undo: drop the four tables, the trigger and the functions below, and re-run silo_delete_delivery()
-- from 20261210120000.

-- 1. Who did what. Written by the database only, and it goes with the workspace.
CREATE TABLE IF NOT EXISTS public.silo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  -- No foreign keys: the record outlives the project and the member.
  delivery_id uuid NOT NULL,
  title text NOT NULL,
  action text NOT NULL CHECK (action IN ('archive_started', 'archived', 'archive_failed',
    'restore_started', 'restored', 'restore_failed', 'deleted')),
  actor_id uuid,
  bytes bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS silo_events_workspace ON public.silo_events (workspace_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.silo_log_job()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' THEN RETURN NULL; END IF;
    v_action := NEW.kind || '_started';
  ELSIF NEW.state = 'cleanup' AND OLD.state <> 'cleanup' THEN
    v_action := CASE NEW.kind WHEN 'archive' THEN 'archived' ELSE 'restored' END;
  ELSIF NEW.state = 'failed' AND OLD.state NOT IN ('failed', 'cleanup') THEN
    v_action := NEW.kind || '_failed';
  ELSE
    RETURN NULL;
  END IF;
  INSERT INTO public.silo_events (workspace_id, delivery_id, title, action, actor_id, bytes)
  SELECT NEW.workspace_id, NEW.delivery_id,
    COALESCE((SELECT d.title FROM public.deliveries d WHERE d.id = NEW.delivery_id), 'Deleted project'), v_action,
    NEW.requested_by, NEW.bytes
  FROM public.workspaces w WHERE w.id = NEW.workspace_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_silo_log_job ON public.silo_jobs;
CREATE TRIGGER trg_silo_log_job AFTER INSERT OR UPDATE OF state ON public.silo_jobs
  FOR EACH ROW EXECUTE FUNCTION public.silo_log_job();

CREATE OR REPLACE FUNCTION public.silo_activity(p_workspace uuid, p_limit integer)
RETURNS TABLE (id uuid, title text, action text, actor text, bytes bigint, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT e.id, e.title, e.action,
    CASE WHEN e.actor_id IS NULL THEN NULL
      ELSE COALESCE(NULLIF(u.full_name, ''), au.email::text, 'A former member') END,
    e.bytes, e.created_at
  FROM public.silo_events e
  LEFT JOIN public.user_profiles u ON u.id = e.actor_id
  LEFT JOIN auth.users au ON au.id = e.actor_id
  WHERE e.workspace_id = p_workspace ORDER BY e.created_at DESC LIMIT least(p_limit, 200)
$$;

-- 2. What a deleted project leaves in active storage: its covers, and everything under its files'
--    own prefixes (cropped thumbnails, and copies of a restore that didn't finish).
CREATE TABLE IF NOT EXISTS public.silo_leftovers (
  delivery_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  asset_ids uuid[] NOT NULL,
  -- An upload that was still allowed when the project was deleted is over by then.
  next_at timestamptz NOT NULL DEFAULT now() + interval '1 hour',
  created_at timestamptz NOT NULL DEFAULT now()
);

DROP FUNCTION IF EXISTS public.silo_delete_delivery(uuid);
CREATE OR REPLACE FUNCTION public.silo_delete_delivery(p_delivery uuid, p_user uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d record;
BEGIN
  SELECT id, workspace_id, title INTO d FROM public.deliveries WHERE id = p_delivery AND silo_status = 'archived' FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.silo_jobs WHERE delivery_id = p_delivery AND state IN ('queued', 'waiting', 'cleanup')) THEN
    RETURN false;
  END IF;
  INSERT INTO public.silo_events (workspace_id, delivery_id, title, action, actor_id, bytes)
  SELECT d.workspace_id, d.id, d.title, 'deleted', p_user, COALESCE(sum(o.bytes), 0)
  FROM public.silo_objects o WHERE o.delivery_id = p_delivery AND o.state = 'stored';
  INSERT INTO public.silo_leftovers (delivery_id, workspace_id, asset_ids)
  SELECT d.id, d.workspace_id, COALESCE(array_agg(a.id), '{}') FROM public.assets a WHERE a.delivery_id = p_delivery AND a.in_silo
  ON CONFLICT DO NOTHING;
  UPDATE public.silo_objects SET state = 'deleting' WHERE delivery_id = p_delivery AND state IN ('uploading', 'stored');
  -- Files of it that were in Trash before stay there.
  UPDATE public.assets SET delivery_id = NULL WHERE delivery_id = p_delivery AND NOT in_silo;
  DELETE FROM public.assets WHERE delivery_id = p_delivery AND in_silo;
  DELETE FROM public.deliveries WHERE id = p_delivery;
  RETURN true;
END $$;

-- Taking one puts it off for an hour, so a run that is killed only delays it.
CREATE OR REPLACE FUNCTION public.silo_leftovers_next(p_limit integer)
RETURNS TABLE (delivery_id uuid, workspace_id uuid, asset_ids uuid[])
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.silo_leftovers l SET next_at = now() + interval '1 hour'
  WHERE l.delivery_id IN (SELECT x.delivery_id FROM public.silo_leftovers x WHERE x.next_at <= now()
    ORDER BY x.next_at LIMIT p_limit FOR UPDATE SKIP LOCKED)
    AND NOT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.id = l.delivery_id)
  RETURNING l.delivery_id, l.workspace_id, l.asset_ids
$$;
CREATE OR REPLACE FUNCTION public.silo_leftovers_done(p_delivery uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.silo_leftovers WHERE delivery_id = p_delivery
$$;
-- Of these stored objects, the ones nothing in the workspace names any more.
CREATE OR REPLACE FUNCTION public.silo_unused_keys(p_workspace uuid, p_keys text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(k), '[]'::jsonb) FROM unnest(p_keys) k
  WHERE NOT EXISTS (SELECT 1 FROM public.asset_versions v JOIN public.assets a ON a.id = v.asset_id
      WHERE a.workspace_id = p_workspace AND position(k in to_jsonb(v)::text) > 0)
    AND NOT EXISTS (SELECT 1 FROM public.deliveries d WHERE d.workspace_id = p_workspace AND position(k in to_jsonb(d)::text) > 0)
    AND NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.workspace_id = p_workspace AND position(k in to_jsonb(p)::text) > 0)
    AND NOT EXISTS (SELECT 1 FROM public.portfolios p WHERE p.workspace_id = p_workspace AND position(k in to_jsonb(p)::text) > 0)
    AND NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = p_workspace AND position(k in to_jsonb(w)::text) > 0)
$$;

-- 3. The daily comparison with the bucket. It reports and never deletes anything.
CREATE TABLE IF NOT EXISTS public.silo_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  cursor text NOT NULL DEFAULT '',
  objects bigint NOT NULL DEFAULT 0,
  -- Too many missing to look at each: earlier findings aren't taken as solved.
  partial boolean NOT NULL DEFAULT false,
  lease_token uuid,
  lease_until timestamptz,
  error text,
  told_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.silo_findings (
  archive_key text PRIMARY KEY,
  -- missing: recorded, not in the bucket. extra: in the bucket, not recorded. size, class: not as
  -- recorded. lost: an archived version without a record.
  problem text NOT NULL CHECK (problem IN ('missing', 'extra', 'size', 'class', 'lost')),
  detail text,
  first_check uuid NOT NULL,
  last_check uuid NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
-- The bucket lists its keys in byte order.
CREATE INDEX IF NOT EXISTS silo_objects_byte_order ON public.silo_objects (archive_key COLLATE "C") WHERE state = 'stored';

CREATE OR REPLACE FUNCTION public.silo_check_hold(p_check uuid, p_token uuid)
RETURNS public.silo_checks LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.silo_checks;
BEGIN
  UPDATE public.silo_checks SET lease_until = now() + interval '5 minutes'
  WHERE id = p_check AND lease_token = p_token AND finished_at IS NULL RETURNING * INTO c;
  IF NOT FOUND THEN RAISE EXCEPTION 'silo_lease_lost' USING ERRCODE = 'P0001'; END IF;
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.silo_find(p_check uuid, p_key text, p_problem text, p_detail text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.silo_findings AS f (archive_key, problem, detail, first_check, last_check)
  VALUES (p_key, p_problem, p_detail, p_check, p_check)
  ON CONFLICT (archive_key) DO UPDATE SET problem = EXCLUDED.problem, detail = EXCLUDED.detail, last_check = p_check,
    -- Back again after it was solved, or another problem: news.
    first_check = CASE WHEN f.resolved_at IS NOT NULL OR f.problem <> EXCLUDED.problem THEN p_check ELSE f.first_check END,
    found_at = CASE WHEN f.resolved_at IS NOT NULL OR f.problem <> EXCLUDED.problem THEN now() ELSE f.found_at END,
    resolved_at = NULL
$$;

-- The comparison to go on with, or a new one when the last began a day ago. Nothing while another run has it.
CREATE OR REPLACE FUNCTION public.silo_check_claim()
RETURNS TABLE (check_id uuid, token uuid, after text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.silo_checks;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('silo_check'));
  SELECT * INTO c FROM public.silo_checks x WHERE x.finished_at IS NULL ORDER BY x.started_at LIMIT 1;
  IF FOUND THEN
    IF c.lease_until > now() THEN RETURN; END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.silo_checks x WHERE x.started_at > now() - interval '1 day') THEN RETURN; END IF;
    DELETE FROM public.silo_checks x WHERE x.started_at < now() - interval '90 days';
    INSERT INTO public.silo_checks DEFAULT VALUES RETURNING * INTO c;
  END IF;
  RETURN QUERY UPDATE public.silo_checks x SET lease_token = gen_random_uuid(), lease_until = now() + interval '5 minutes'
  WHERE x.id = c.id RETURNING x.id, x.lease_token, x.cursor;
END $$;

-- One page of the bucket's list, as the bucket sorts it. p_until: its last key, NULL on the last page.
-- Answers with recorded objects that aren't on it (200 at most): the caller looks at each one first.
CREATE OR REPLACE FUNCTION public.silo_check_page(p_check uuid, p_token uuid, p_until text, p_keys text[], p_sizes bigint[], p_classes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.silo_checks; r record;
BEGIN
  c := public.silo_check_hold(p_check, p_token);
  FOR r IN SELECT l.k, l.s, l.cl, o.state, o.bytes, o.storage_class, o.deleted_at
    FROM unnest(p_keys, p_sizes, p_classes) AS l(k, s, cl) LEFT JOIN public.silo_objects o ON o.archive_key = l.k LOOP
    IF r.state IS NULL THEN
      PERFORM public.silo_find(p_check, r.k, 'extra', r.s || ' bytes, never recorded');
    ELSIF r.state = 'deleted' AND r.deleted_at < c.started_at THEN
      PERFORM public.silo_find(p_check, r.k, 'extra', r.s || ' bytes, deleted before');
    ELSIF r.state = 'stored' AND r.s <> r.bytes THEN
      PERFORM public.silo_find(p_check, r.k, 'size', r.s || ' bytes instead of ' || r.bytes);
    ELSIF r.state = 'stored' AND r.cl <> r.storage_class THEN
      PERFORM public.silo_find(p_check, r.k, 'class', r.cl || ' instead of ' || r.storage_class);
    END IF;
  END LOOP;
  RETURN COALESCE((SELECT jsonb_agg(m.archive_key) FROM (
    SELECT o.archive_key FROM public.silo_objects o
    WHERE o.state = 'stored' AND o.stored_at < c.started_at AND o.archive_key COLLATE "C" > c.cursor COLLATE "C"
      AND (p_until IS NULL OR o.archive_key COLLATE "C" <= p_until COLLATE "C")
      AND NOT EXISTS (SELECT 1 FROM unnest(p_keys) k WHERE k = o.archive_key)
    ORDER BY o.archive_key COLLATE "C" LIMIT 200) m), '[]'::jsonb);
END $$;

-- Records what's missing for sure and goes on, or finishes after the last page.
CREATE OR REPLACE FUNCTION public.silo_check_next(p_check uuid, p_token uuid, p_until text, p_objects integer, p_missing text[], p_partial boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.silo_checks;
BEGIN
  c := public.silo_check_hold(p_check, p_token);
  PERFORM public.silo_find(p_check, o.archive_key, 'missing', o.bytes || ' bytes')
  FROM public.silo_objects o WHERE o.archive_key = ANY (p_missing) AND o.state = 'stored';
  UPDATE public.silo_checks SET objects = objects + p_objects, partial = partial OR p_partial, error = NULL,
    cursor = COALESCE(p_until, cursor), lease_until = now() WHERE id = p_check;
  IF p_until IS NOT NULL THEN RETURN; END IF;
  PERFORM public.silo_find(p_check, x.raw_file_url, 'lost', 'version ' || x.id) FROM (
    SELECT v.id, v.raw_file_url FROM public.asset_versions v
    WHERE v.raw_file_url LIKE 'silo://%'
      AND NOT EXISTS (SELECT 1 FROM public.silo_objects o WHERE 'silo://' || o.archive_key = v.raw_file_url AND o.state = 'stored')
    LIMIT 200) x;
  IF NOT (c.partial OR p_partial) THEN
    UPDATE public.silo_findings SET resolved_at = now() WHERE resolved_at IS NULL AND last_check <> p_check;
  END IF;
  UPDATE public.silo_checks SET finished_at = now(), lease_token = NULL WHERE id = p_check;
END $$;

CREATE OR REPLACE FUNCTION public.silo_check_failed(p_check uuid, p_token uuid, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.silo_checks SET error = left(p_error, 500), lease_until = now() + interval '10 minutes'
  WHERE id = p_check AND lease_token = p_token AND finished_at IS NULL
$$;

-- For admin and the alert: the last finished comparison, what's open, and whether we were told.
CREATE OR REPLACE FUNCTION public.silo_check_status()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'finished_at', l.finished_at, 'objects', l.objects, 'partial', COALESCE(l.partial, false),
    'error', (SELECT c.error FROM public.silo_checks c WHERE c.finished_at IS NULL ORDER BY c.started_at DESC LIMIT 1),
    'open', (SELECT count(*) FROM public.silo_findings f WHERE f.resolved_at IS NULL),
    'untold', (SELECT count(*) FROM public.silo_findings f JOIN public.silo_checks c ON c.id = f.first_check
               WHERE f.resolved_at IS NULL AND c.finished_at IS NOT NULL AND c.told_at IS NULL),
    'sample', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM (
      SELECT f.archive_key, f.problem, f.detail, f.found_at FROM public.silo_findings f WHERE f.resolved_at IS NULL
      ORDER BY f.problem = 'extra', f.found_at DESC LIMIT 20) s), '[]'::jsonb))
  FROM (SELECT 1) one LEFT JOIN LATERAL (
    SELECT * FROM public.silo_checks c WHERE c.finished_at IS NOT NULL ORDER BY c.finished_at DESC LIMIT 1) l ON true
$$;
CREATE OR REPLACE FUNCTION public.silo_check_told()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.silo_checks SET told_at = now() WHERE finished_at IS NOT NULL AND told_at IS NULL
$$;

DO $$
DECLARE t text; f record;
BEGIN
  FOREACH t IN ARRAY ARRAY['silo_events', 'silo_leftovers', 'silo_checks', 'silo_findings'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', t);
    IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.%I', t);
      EXECUTE format('CREATE POLICY "Two-factor sign-in finished" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
        'USING ((SELECT public.two_factor_satisfied())) WITH CHECK ((SELECT public.two_factor_satisfied()))', t);
    END IF;
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'silo\_%'
             AND p.proname NOT IN ('silo_locked', 'silo_locked_now') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
