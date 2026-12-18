-- ============================================================================
-- WAITLIST: production hardening
-- Date: 2026-12-20
--
-- 1. Normalizes any legacy mixed-case emails so ON CONFLICT (email) matches.
-- 2. Updates waitlist_set_link so issuing a primary link cancels queued
--    invite/reminder messages (preventing cron from overwriting a manually
--    copied link).
-- 3. Adds waitlist_replace_link + waitlist_restore_link so a failed resend or
--    reminder email restores the recipient's previous working invite link.
-- 4. Adds waitlist_release_message so the email circuit breaker puts untried
--    messages back in the queue without burning retry attempts.
--
-- Safe to re-run. Needs 20261201140000_waitlist_console.sql. Service role only.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Normalize legacy mixed-case emails
-- ---------------------------------------------------------------------------
UPDATE public.waitlist_entries
SET email = lower(btrim(email))
WHERE email <> lower(btrim(email))
  AND NOT EXISTS (
    SELECT 1 FROM public.waitlist_entries AS other
    WHERE other.email = lower(btrim(waitlist_entries.email))
      AND other.id <> waitlist_entries.id
  );

-- ---------------------------------------------------------------------------
-- 2. Cancel queued invites/reminders when a new primary link is set
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.waitlist_set_link(
  p_entry_id uuid, p_token_hash text, p_days integer, p_reminder boolean DEFAULT false
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_expires_at timestamptz;
BEGIN
  UPDATE public.waitlist_entries AS w
  SET invite_token_hash = CASE WHEN p_reminder THEN w.invite_token_hash ELSE p_token_hash END,
      reminder_token_hash = CASE WHEN p_reminder THEN p_token_hash END,
      invite_expires_at = CASE WHEN p_reminder THEN w.invite_expires_at
                               ELSE now() + make_interval(days => LEAST(GREATEST(p_days, 1), 90)) END,
      updated_at = now()
  WHERE w.id = p_entry_id AND w.status = 'invited'
  RETURNING w.invite_expires_at INTO v_expires_at;

  IF FOUND AND NOT p_reminder THEN
    -- Any queued invite or reminder is superseded by this link.
    -- A message currently being sent is in state = 'sending' and is unaffected.
    UPDATE public.waitlist_messages AS m
    SET state = 'cancelled'
    WHERE m.entry_id = p_entry_id
      AND m.kind IN ('invite', 'reminder')
      AND m.state = 'queued';
  END IF;

  RETURN v_expires_at;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Replace and restore invite links around email delivery
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.waitlist_replace_link(
  p_entry_id uuid, p_token_hash text, p_days integer, p_reminder boolean DEFAULT false
)
RETURNS TABLE (
  expires_at timestamptz,
  prev_invite_token_hash text,
  prev_reminder_token_hash text,
  prev_invite_expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prev_invite text;
  v_prev_reminder text;
  v_prev_expires timestamptz;
  v_new_expires timestamptz;
BEGIN
  SELECT w.invite_token_hash, w.reminder_token_hash, w.invite_expires_at
  INTO v_prev_invite, v_prev_reminder, v_prev_expires
  FROM public.waitlist_entries AS w
  WHERE w.id = p_entry_id AND w.status = 'invited'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_new_expires := public.waitlist_set_link(p_entry_id, p_token_hash, p_days, p_reminder);
  IF v_new_expires IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT v_new_expires, v_prev_invite, v_prev_reminder, v_prev_expires;
END;
$$;

CREATE OR REPLACE FUNCTION public.waitlist_restore_link(
  p_entry_id uuid,
  p_expected_hash text,
  p_reminder boolean,
  p_prev_invite_token_hash text,
  p_prev_reminder_token_hash text,
  p_prev_invite_expires_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_reminder THEN
    UPDATE public.waitlist_entries AS w
    SET reminder_token_hash = p_prev_reminder_token_hash,
        updated_at = now()
    WHERE w.id = p_entry_id
      AND w.status = 'invited'
      AND w.reminder_token_hash = p_expected_hash;
  ELSE
    UPDATE public.waitlist_entries AS w
    SET invite_token_hash = p_prev_invite_token_hash,
        reminder_token_hash = p_prev_reminder_token_hash,
        invite_expires_at = p_prev_invite_expires_at,
        updated_at = now()
    WHERE w.id = p_entry_id
      AND w.status = 'invited'
      AND w.invite_token_hash = p_expected_hash;
  END IF;
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Release untried messages without consuming retry attempts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.waitlist_release_message(
  p_id uuid, p_attempt integer, p_delay_minutes integer DEFAULT 5
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.waitlist_messages AS m
  SET state = 'queued',
      attempts = GREATEST(m.attempts - 1, 0),
      next_attempt_at = now() + make_interval(mins => LEAST(GREATEST(p_delay_minutes, 1), 60))
  WHERE m.id = p_id AND m.state = 'sending' AND m.attempts = p_attempt
$$;

-- ---------------------------------------------------------------------------
-- 5. Access: service role only
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_fn regprocedure;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'waitlist_set_link', 'waitlist_replace_link', 'waitlist_restore_link', 'waitlist_release_message'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END;
$$;
