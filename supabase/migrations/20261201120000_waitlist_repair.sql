-- ============================================================================
-- WAITLIST: repair
-- Date: 2026-12-01
--
-- The app wrote waitlist_entries.updated_at and registered_at, which the baseline table doesn't
-- have, so invites, claims and referral credits failed. This adds them, stores only the hash of
-- an invite token, makes invites expire, and moves the writes that race into functions.
--
-- Works whether or not the columns are already there. Safe to re-run.
-- Apply before deploying the code that uses it. Service role only.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.waitlist_entries
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS registered_at timestamptz,
  ADD COLUMN IF NOT EXISTS registered_user_id uuid,
  ADD COLUMN IF NOT EXISTS invite_token_hash text,
  ADD COLUMN IF NOT EXISTS invite_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS invite_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS email_key text;

COMMENT ON COLUMN public.waitlist_entries.invite_token_hash IS
  'SHA-256 (hex) of the invite link''s token. The token itself is only ever in the email.';
COMMENT ON COLUMN public.waitlist_entries.email_key IS
  'The address without +tags (and, for Gmail, dots), so one inbox can''t refer itself.';

CREATE UNIQUE INDEX IF NOT EXISTS waitlist_entries_invite_token_hash_key
  ON public.waitlist_entries (invite_token_hash);
CREATE INDEX IF NOT EXISTS idx_waitlist_email_key ON public.waitlist_entries (email_key);

-- The baseline has no check on status. NOT VALID: rows already there aren't checked.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.waitlist_entries'::regclass AND conname = 'waitlist_entries_status_check'
  ) THEN
    ALTER TABLE public.waitlist_entries ADD CONSTRAINT waitlist_entries_status_check
      CHECK (status IN ('pending', 'invited', 'registered', 'rejected')) NOT VALID;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.waitlist_email_key(p_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN split_part(e, '@', 2) IN ('gmail.com', 'googlemail.com')
      THEN replace(split_part(split_part(e, '@', 1), '+', 1), '.', '') || '@gmail.com'
    ELSE split_part(split_part(e, '@', 1), '+', 1) || '@' || split_part(e, '@', 2)
  END
  FROM (SELECT lower(btrim(p_email)) AS e) AS s
$$;

-- ---------------------------------------------------------------------------
-- 2. Rows already there
-- ---------------------------------------------------------------------------
UPDATE public.waitlist_entries
SET email_key = public.waitlist_email_key(email)
WHERE email_key IS NULL;

-- joined_at is the baseline's name for the registration time. A table without it has nothing to copy.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'waitlist_entries' AND column_name = 'joined_at'
  ) THEN
    EXECUTE 'UPDATE public.waitlist_entries SET registered_at = joined_at
             WHERE registered_at IS NULL AND joined_at IS NOT NULL AND status = ''registered''';
  END IF;
END;
$$;

-- Links already emailed keep working, for another 7 days.
UPDATE public.waitlist_entries
SET invite_token_hash = encode(sha256(convert_to(invite_token, 'UTF8')), 'hex'),
    invite_expires_at = CASE WHEN status = 'invited' THEN now() + interval '7 days' END,
    invite_count = GREATEST(invite_count, 1),
    invite_token = NULL
WHERE invite_token IS NOT NULL;

-- People who already have an account (a confirmed address) aren't waiting for one.
UPDATE public.waitlist_entries AS w
SET status = 'registered',
    registered_at = COALESCE(w.registered_at, u.created_at),
    registered_user_id = u.id,
    invite_token_hash = NULL,
    invite_expires_at = NULL,
    updated_at = now()
FROM auth.users AS u
WHERE lower(u.email) = lower(w.email)
  AND u.email_confirmed_at IS NOT NULL
  AND w.status IN ('pending', 'invited');

-- ---------------------------------------------------------------------------
-- 3. Functions
-- ---------------------------------------------------------------------------

-- Adds an address once, and credits whoever referred it, in one transaction. created = false when
-- the address was already there: nothing is changed and nobody is credited.
CREATE OR REPLACE FUNCTION public.waitlist_join(
  p_email text,
  p_name text DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_company_size text DEFAULT NULL,
  p_referral_code text DEFAULT NULL,
  p_points integer DEFAULT 10
)
RETURNS TABLE (entry_id uuid, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(p_email));
  v_key text := public.waitlist_email_key(p_email);
  v_code text;
  v_referrer uuid;
  v_id uuid;
BEGIN
  -- One inbox counts as one referral, however many aliases of it join. The lock makes two aliases
  -- joining at the same moment take turns.
  PERFORM pg_advisory_xact_lock(hashtextextended('waitlist:' || v_key, 0));

  SELECT w.id INTO v_referrer
  FROM public.waitlist_entries AS w
  WHERE w.referral_code = upper(btrim(p_referral_code))
    AND w.email_key IS DISTINCT FROM v_key
    AND NOT EXISTS (SELECT 1 FROM public.waitlist_entries AS same WHERE same.email_key = v_key);

  LOOP
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.waitlist_entries AS w WHERE w.referral_code = v_code);
  END LOOP;

  INSERT INTO public.waitlist_entries
    (email, email_key, name, role, company_size, referral_code, referred_by_id, status, priority_score)
  VALUES
    (v_email, v_key, NULLIF(btrim(p_name), ''), NULLIF(btrim(p_role), ''), NULLIF(btrim(p_company_size), ''),
     v_code, v_referrer, 'pending', 0)
  ON CONFLICT (email) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN QUERY SELECT w.id, false FROM public.waitlist_entries AS w WHERE w.email = v_email;
    RETURN;
  END IF;

  IF v_referrer IS NOT NULL THEN
    UPDATE public.waitlist_entries AS w
    SET referral_count = w.referral_count + 1,
        priority_score = w.priority_score + GREATEST(p_points, 0),
        updated_at = now()
    WHERE w.id = v_referrer;
  END IF;

  RETURN QUERY SELECT v_id, true;
END;
$$;

-- Moves one person from pending to invited. False when they weren't pending any more, so two
-- admins inviting at once never invite the same person twice.
CREATE OR REPLACE FUNCTION public.waitlist_invite(p_entry_id uuid, p_token_hash text, p_days integer DEFAULT 7)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w
  SET status = 'invited',
      invite_token_hash = p_token_hash,
      invite_expires_at = now() + make_interval(days => LEAST(GREATEST(p_days, 1), 90)),
      invite_count = w.invite_count + 1,
      invited_at = now(),
      updated_at = now()
  WHERE w.id = p_entry_id AND w.status = 'pending';
  RETURN FOUND;
END;
$$;

-- The email for that invite couldn't be sent: the person goes back to their place in the queue.
-- Matches the token, so a claim or a newer invite is never undone.
CREATE OR REPLACE FUNCTION public.waitlist_undo_invite(p_entry_id uuid, p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w
  SET status = 'pending',
      invite_token_hash = NULL,
      invite_expires_at = NULL,
      invite_count = GREATEST(w.invite_count - 1, 0),
      invited_at = NULL,
      updated_at = now()
  WHERE w.id = p_entry_id AND w.status = 'invited' AND w.invite_token_hash = p_token_hash;
  RETURN FOUND;
END;
$$;

-- Uses an invite: once, before it expires, and only for the address it was sent to.
-- The hash stays, so opening the link again can say it was used.
CREATE OR REPLACE FUNCTION public.waitlist_claim(p_token_hash text, p_email text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w
  SET status = 'registered', registered_at = now(), registered_user_id = p_user_id, updated_at = now()
  WHERE w.invite_token_hash = p_token_hash
    AND w.status = 'invited'
    AND w.invite_expires_at > now()
    AND lower(w.email) = lower(btrim(p_email));
  RETURN FOUND;
END;
$$;

-- Someone on the list got an account without using an invite link. Callers pass a confirmed address.
CREATE OR REPLACE FUNCTION public.waitlist_mark_registered(p_email text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w
  SET status = 'registered', registered_at = now(), registered_user_id = p_user_id, updated_at = now()
  WHERE lower(w.email) = lower(btrim(p_email)) AND w.status IN ('pending', 'invited');
  RETURN FOUND;
END;
$$;

DROP FUNCTION IF EXISTS public.admin_waitlist_stats();
CREATE FUNCTION public.admin_waitlist_stats()
RETURNS TABLE (total bigint, pending bigint, invited bigint, registered bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*),
         count(*) FILTER (WHERE status = 'pending'),
         count(*) FILTER (WHERE status = 'invited'),
         count(*) FILTER (WHERE status = 'registered')
  FROM public.waitlist_entries
$$;

-- ---------------------------------------------------------------------------
-- 4. Access: service role only
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.waitlist_email_key(text),
  public.waitlist_join(text, text, text, text, text, integer),
  public.waitlist_invite(uuid, text, integer),
  public.waitlist_undo_invite(uuid, text),
  public.waitlist_claim(text, text, uuid),
  public.waitlist_mark_registered(text, uuid),
  public.admin_waitlist_stats()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.waitlist_email_key(text),
  public.waitlist_join(text, text, text, text, text, integer),
  public.waitlist_invite(uuid, text, integer),
  public.waitlist_undo_invite(uuid, text),
  public.waitlist_claim(text, text, uuid),
  public.waitlist_mark_registered(text, uuid),
  public.admin_waitlist_stats()
TO service_role;
