-- Which client notes and replies each member has seen, for the "new" marks in the studio.
-- One row per member and file version: everything up to seen_through has been looked at.
-- Safe to re-run.
-- Undo: DROP TABLE public.feedback_seen; DROP FUNCTION public.guard_feedback_seen();

DO $$
DECLARE v_first boolean := to_regclass('public.feedback_seen') IS NULL;
BEGIN
  CREATE TABLE IF NOT EXISTS public.feedback_seen (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    asset_version_id uuid NOT NULL REFERENCES public.asset_versions(id) ON DELETE CASCADE,
    seen_through timestamptz NOT NULL,
    PRIMARY KEY (user_id, asset_version_id)
  );

  -- Notes from before this existed count as seen: otherwise every old note would show as new.
  -- First run only, so a re-run never hides notes that really are new.
  IF v_first THEN
    INSERT INTO public.feedback_seen (user_id, asset_version_id, seen_through)
    SELECT DISTINCT m.user_id, f.asset_version_id, now()
    FROM public.feedback f
    JOIN public.asset_versions v ON v.id = f.asset_version_id
    JOIN public.assets a ON a.id = v.asset_id
    JOIN (
      SELECT workspace_id, user_id FROM public.workspace_members
      UNION
      SELECT id, owner_id FROM public.workspaces
    ) m ON m.workspace_id = a.workspace_id
    JOIN auth.users u ON u.id = m.user_id
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS feedback_seen_version ON public.feedback_seen (asset_version_id);

ALTER TABLE public.feedback_seen ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feedback_seen FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.feedback_seen TO authenticated;
GRANT ALL ON public.feedback_seen TO service_role;

DROP POLICY IF EXISTS "Members read their own seen marks" ON public.feedback_seen;
CREATE POLICY "Members read their own seen marks" ON public.feedback_seen
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Members add their own seen marks" ON public.feedback_seen;
CREATE POLICY "Members add their own seen marks" ON public.feedback_seen
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.asset_versions v
      JOIN public.assets a ON a.id = v.asset_id
      WHERE v.id = feedback_seen.asset_version_id AND public.has_workspace_role(a.workspace_id, 'viewer')
    )
  );

DROP POLICY IF EXISTS "Members move their own seen marks" ON public.feedback_seen;
CREATE POLICY "Members move their own seen marks" ON public.feedback_seen
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.feedback_seen;
    CREATE POLICY "Two-factor sign-in finished" ON public.feedback_seen
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END $$;

-- A mark never moves back (two tabs), never past now (a note written later must still show as
-- new), and stays on its file version.
CREATE OR REPLACE FUNCTION public.guard_feedback_seen()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.seen_through := least(NEW.seen_through, clock_timestamp());
  IF TG_OP = 'UPDATE' THEN
    NEW.user_id := OLD.user_id;
    NEW.asset_version_id := OLD.asset_version_id;
    NEW.seen_through := greatest(OLD.seen_through, NEW.seen_through);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_feedback_seen() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_feedback_seen ON public.feedback_seen;
CREATE TRIGGER trg_guard_feedback_seen
  BEFORE INSERT OR UPDATE ON public.feedback_seen
  FOR EACH ROW EXECUTE FUNCTION public.guard_feedback_seen();
