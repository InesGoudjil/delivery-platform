-- ============================================================================
-- WAITLIST: closing sign-up for real
--
-- waitlist_before_user_created is a Supabase Auth "before user created" hook. Pages and actions
-- check too, but Google sign-in and direct calls to Supabase with the public key only meet this.
-- Nothing happens until it's enabled: Supabase dashboard -> Authentication -> Hooks.
--
-- While the saved switch (site_settings "waitlist") is on, a new account needs a live waitlist
-- invite, a pending workspace invitation, or an admin making it. It fails open: if the check itself
-- breaks, sign-up works, because an outage of sign-up is worse than one early account.
-- Safe to re-run. Needs 20261201120000_waitlist_repair.sql.
-- ============================================================================

-- Addresses a platform admin is making an account for right now (Admin -> Users -> New client).
CREATE TABLE IF NOT EXISTS public.waitlist_signup_allowances (
  email text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
COMMENT ON TABLE public.waitlist_signup_allowances IS
  'Addresses allowed to sign up for a few minutes while sign-up is closed. Service role only.';
ALTER TABLE public.waitlist_signup_allowances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.waitlist_signup_allowances FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.waitlist_signup_allowances TO service_role;

DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.waitlist_signup_allowances;
    CREATE POLICY "Two-factor sign-in finished" ON public.waitlist_signup_allowances
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.waitlist_allow_signup(p_email text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.waitlist_signup_allowances WHERE expires_at < now();
  INSERT INTO public.waitlist_signup_allowances (email, expires_at)
  VALUES (lower(btrim(p_email)), now() + interval '15 minutes')
  ON CONFLICT (email) DO UPDATE SET expires_at = EXCLUDED.expires_at;
$$;

CREATE OR REPLACE FUNCTION public.waitlist_before_user_created(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(event -> 'user' ->> 'email'));
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.site_settings AS s
    WHERE s.key = 'waitlist' AND s.value -> 'enabled' = 'true'::jsonb
  ) THEN
    RETURN '{}'::jsonb;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.waitlist_entries AS w
    WHERE lower(w.email) = v_email AND w.status = 'invited' AND w.invite_expires_at > now()
  ) OR EXISTS (
    SELECT 1 FROM public.workspace_invitations AS i
    WHERE lower(i.email) = v_email AND i.status = 'pending' AND i.expires_at > now()
  ) OR EXISTS (
    SELECT 1 FROM public.waitlist_signup_allowances AS a
    WHERE a.email = v_email AND a.expires_at > now()
  ) THEN
    RETURN '{}'::jsonb;
  END IF;

  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Sign-up is by invitation for now. Join the waitlist and we''ll email you an invite.'
  ));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'waitlist_before_user_created failed, sign-up allowed: %', SQLERRM;
  RETURN '{}'::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.waitlist_allow_signup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.waitlist_allow_signup(text) TO service_role;
REVOKE ALL ON FUNCTION public.waitlist_before_user_created(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.waitlist_before_user_created(jsonb) TO supabase_auth_admin;
