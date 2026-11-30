-- The room that Trash restores files into ("Recovered files") doesn't count against the plan's
-- room limit, so the database has to know which room that is. A title can't say it: members choose
-- titles. Only the server sets the flag, one room per workspace.
--
-- The app works with and without this migration. Safe to re-run.
-- Undo: drop the trigger, the function, the index and the column.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'deliveries' AND column_name = 'is_recovery'
  ) THEN
    ALTER TABLE public.deliveries ADD COLUMN is_recovery boolean NOT NULL DEFAULT false;

    -- Only when the column is new: run again later, this would let members flag a room by its title.
    UPDATE public.deliveries d SET is_recovery = true
    WHERE d.id IN (
      SELECT DISTINCT ON (r.workspace_id) r.id
      FROM public.deliveries r
      WHERE r.title = 'Recovered files' AND r.status = 'draft'
        AND r.description = 'Files restored from Trash after their delivery was deleted.'
      ORDER BY r.workspace_id, r.created_at, r.id
    );
  END IF;
END $$;

COMMENT ON COLUMN public.deliveries.is_recovery IS
  'The room Trash restores into. Not counted against the room limit while a draft. Server only.';

CREATE UNIQUE INDEX IF NOT EXISTS deliveries_one_recovery_room
  ON public.deliveries (workspace_id) WHERE is_recovery;

CREATE OR REPLACE FUNCTION public.guard_recovery_room()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND (
    (TG_OP = 'INSERT' AND NEW.is_recovery)
    OR (TG_OP = 'UPDATE' AND NEW.is_recovery IS DISTINCT FROM OLD.is_recovery)
  ) THEN
    RAISE EXCEPTION 'deliveries.is_recovery can''t be set' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_recovery_room() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_recovery_room ON public.deliveries;
CREATE TRIGGER trg_guard_recovery_room
  BEFORE INSERT OR UPDATE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.guard_recovery_room();
