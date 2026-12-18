-- Billing emails are sent once each, and members over a plan's seats become read-only 14 days after
-- the plan stopped covering them. Nobody is removed. The app works with and without this
-- migration (no billing emails, no read-only members). Safe to re-run.
-- Undo: re-run has_workspace_role() and is_workspace_admin() from 20261111120000/120100, drop the
-- trigger, the two tables, the function and the column.

-- 1. What was emailed. One row per email, claimed before sending.
CREATE TABLE IF NOT EXISTS public.billing_emails (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL,
  key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, kind, key)
);
COMMENT ON TABLE public.billing_emails IS 'Billing emails already sent, so each goes out once. Service role only.';
ALTER TABLE public.billing_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.billing_emails TO service_role;
DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.billing_emails;
    CREATE POLICY "Two-factor sign-in finished" ON public.billing_emails
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END $$;

-- 2. Read-only members.
ALTER TABLE public.workspace_members ADD COLUMN IF NOT EXISTS read_only_at timestamptz;
COMMENT ON COLUMN public.workspace_members.read_only_at IS
  'Set while the plan has no seat for this member: they can look, not change. Server only.';
DROP TRIGGER IF EXISTS trg_guard_member_read_only ON public.workspace_members;
CREATE TRIGGER trg_guard_member_read_only BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_immutable_columns('read_only_at');

CREATE OR REPLACE FUNCTION public.has_workspace_role(ws_id uuid, min_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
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
    AND EXISTS (
      SELECT 1 FROM public.workspace_members
      WHERE workspace_id = ws_id AND user_id = u_id AND role IN ('owner', 'admin') AND read_only_at IS NULL
    );
$$;

-- 3. Seats after a downgrade. Run by the scheduled job.
CREATE TABLE IF NOT EXISTS public.workspace_seat_overages (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  since timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.workspace_seat_overages IS
  'Workspaces with more members than seats, and since when. Service role only.';
ALTER TABLE public.workspace_seat_overages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_seat_overages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_seat_overages TO service_role;
DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.workspace_seat_overages;
    CREATE POLICY "Two-factor sign-in finished" ON public.workspace_seat_overages
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END $$;

-- Returns what changed: 'over' (newly over, invitations revoked), 'limited' (members made
-- read-only), 'restored'. The owner holds a seat and is never limited; the newest members go first.
CREATE OR REPLACE FUNCTION public.apply_seat_limits(p_now timestamptz DEFAULT now())
RETURNS TABLE (workspace_id uuid, change text, seats integer, members integer, since timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  ws record;
  v_seats integer;
  v_total integer;
  v_since timestamptz;
  v_changed integer;
BEGIN
  FOR ws IN
    SELECT w.id, w.owner_id FROM public.workspaces w
    WHERE EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = w.id AND m.user_id <> w.owner_id)
       OR EXISTS (SELECT 1 FROM public.workspace_seat_overages o WHERE o.workspace_id = w.id)
  LOOP
    -- One at a time with people joining (enforce_seat_limit takes the same lock).
    PERFORM 1 FROM public.workspaces w WHERE w.id = ws.id FOR NO KEY UPDATE;
    v_seats := COALESCE((public.workspace_feature(ws.id, 'team_seats') #>> '{}')::integer, 1);
    SELECT 1 + count(*) INTO v_total FROM public.workspace_members m
    WHERE m.workspace_id = ws.id AND m.user_id <> ws.owner_id;

    IF v_total <= v_seats THEN
      DELETE FROM public.workspace_seat_overages o WHERE o.workspace_id = ws.id;
    ELSE
      SELECT o.since INTO v_since FROM public.workspace_seat_overages o WHERE o.workspace_id = ws.id;
      IF NOT FOUND THEN
        INSERT INTO public.workspace_seat_overages (workspace_id, since) VALUES (ws.id, p_now);
        UPDATE public.workspace_invitations i SET status = 'revoked' WHERE i.workspace_id = ws.id AND i.status = 'pending';
        RETURN QUERY SELECT ws.id, 'over'::text, v_seats, v_total, p_now;
        CONTINUE;
      END IF;
      CONTINUE WHEN p_now < v_since + interval '14 days';
    END IF;

    -- Seats go to the longest-standing members; whoever has none is read-only.
    WITH ranked AS (
      SELECT m.id, m.read_only_at, row_number() OVER (ORDER BY m.joined_at, m.id) AS n
      FROM public.workspace_members m WHERE m.workspace_id = ws.id AND m.user_id <> ws.owner_id
    )
    UPDATE public.workspace_members m SET read_only_at = CASE WHEN r.n <= v_seats - 1 THEN NULL ELSE p_now END
    FROM ranked r
    WHERE r.id = m.id AND (r.n <= v_seats - 1) IS DISTINCT FROM (r.read_only_at IS NULL);
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    IF v_changed > 0 THEN
      RETURN QUERY SELECT ws.id, CASE WHEN v_total > v_seats THEN 'limited' ELSE 'restored' END, v_seats, v_total, v_since;
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_seat_limits(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_seat_limits(timestamptz) TO service_role;
