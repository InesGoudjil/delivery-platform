-- ============================================================================
-- WAITLIST: double opt-in and abuse hardening
-- Date: 2026-12-21
--
-- 1. Double opt-in. A join stores the address and its referrer, nothing more. Consent, the
--    referral credit and every marketing audience wait until the person clicks the "Confirm your
--    spot" link that is emailed to the address (waitlist_set_confirm_token / waitlist_confirm).
--    Rows already there are grandfathered as confirmed.
-- 2. Referral credit is capped per referrer (site_settings waitlist.referralCap, default 25), is
--    taken back when the referred entry is rejected or deleted, and is stored per row.
-- 3. Status emails: not to unsubscribed, rejected or registered people; at most 5 confirmation
--    emails per person per 30 days.
-- 4. Broadcasts, reminders and cohort invites only reach confirmed people.
-- 5. A database-level cap on new joins per hour (waitlist.joinsPerHourCap, default 500) that
--    doesn't depend on Redis.
-- 6. The sign-up hook fails closed, compares the address directly, and only lets a workspace
--    invitation through when the inviting workspace has an active or trialing subscription.
-- 7. Exposure: no policy or grant lets a browser role read the waitlist tables any more;
--    get_waitlist_position is dropped (nothing uses it).
-- 8. CHECK constraints, email_key NOT NULL, and waitlist_purge() for retention.
--
-- Safe to re-run. Needs 20261220120000_waitlist_hardening.sql. Service role only.
-- Apply before deploying the code that uses it.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns, and rows already there
-- ---------------------------------------------------------------------------
-- The backfill must run once: on a re-run, a person who hasn't confirmed yet would be confirmed.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'waitlist_entries' AND column_name = 'confirmed_at'
  ) THEN
    ALTER TABLE public.waitlist_entries
      ADD COLUMN confirmed_at timestamptz,
      ADD COLUMN confirm_token_hash text,
      ADD COLUMN referral_credited_at timestamptz,
      ADD COLUMN referral_points integer NOT NULL DEFAULT 0;

    -- Everyone who joined before double opt-in is treated as confirmed.
    UPDATE public.waitlist_entries
    SET confirmed_at = COALESCE(consent_at, created_at);

    -- Referrals credited at join time: the referrer already got the points. 10 is the default
    -- value of waitlist.referralPoints; the reversal never takes a score below 0.
    UPDATE public.waitlist_entries
    SET referral_credited_at = created_at,
        referral_points = 10
    WHERE referred_by_id IS NOT NULL;
  END IF;
END;
$$;

COMMENT ON COLUMN public.waitlist_entries.confirmed_at IS
  'When the person clicked the confirmation link emailed to this address. Null: not proven to be theirs.';
COMMENT ON COLUMN public.waitlist_entries.confirm_token_hash IS
  'SHA-256 (hex) of the confirmation link''s token. Kept after confirming so reopening the link still works.';
COMMENT ON COLUMN public.waitlist_entries.referral_credited_at IS
  'Set when this entry''s referrer was credited. Cleared when the credit is taken back.';
COMMENT ON COLUMN public.waitlist_entries.referral_points IS
  'Points the referrer gets (and loses again) for this entry. Fixed when the person joined.';

CREATE UNIQUE INDEX IF NOT EXISTS waitlist_entries_confirm_token_hash_key
  ON public.waitlist_entries (confirm_token_hash) WHERE confirm_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_waitlist_created_at ON public.waitlist_entries (created_at);
CREATE INDEX IF NOT EXISTS idx_waitlist_confirmed_at ON public.waitlist_entries (confirmed_at) WHERE confirmed_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. email_key is never null: a trigger fills it, then the column is NOT NULL
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.waitlist_entries_set_email_key()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.email_key := public.waitlist_email_key(NEW.email);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS waitlist_entries_set_email_key ON public.waitlist_entries;
CREATE TRIGGER waitlist_entries_set_email_key
  BEFORE INSERT OR UPDATE OF email ON public.waitlist_entries
  FOR EACH ROW EXECUTE FUNCTION public.waitlist_entries_set_email_key();

UPDATE public.waitlist_entries
SET email_key = public.waitlist_email_key(email)
WHERE email_key IS NULL;

ALTER TABLE public.waitlist_entries ALTER COLUMN email_key SET NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Constraints
-- ---------------------------------------------------------------------------
-- Make rows that would break a new CHECK fit it first.
UPDATE public.waitlist_entries SET name = left(name, 100) WHERE char_length(name) > 100;
UPDATE public.waitlist_entries SET admin_note = left(admin_note, 1000) WHERE char_length(admin_note) > 1000;
UPDATE public.waitlist_entries
SET role = NULL
WHERE role IS NOT NULL AND role NOT IN ('Filmmaker', 'Studio', 'Agency', 'Other');
UPDATE public.waitlist_broadcasts SET subject = left(subject, 150) WHERE char_length(subject) > 150;
UPDATE public.waitlist_broadcasts SET body = left(body, 10000) WHERE char_length(body) > 10000;

-- Adds a CHECK as NOT VALID (new writes are checked at once) and then validates it. A row that
-- still breaks it leaves the constraint NOT VALID with a warning, instead of failing the migration.
CREATE OR REPLACE FUNCTION pg_temp.waitlist_add_check(p_table text, p_name text, p_expr text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = ('public.' || p_table)::regclass AND conname = p_name
  ) THEN
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID', p_table, p_name, p_expr);
  END IF;
  BEGIN
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', p_table, p_name);
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Constraint % on % left NOT VALID: some existing rows break it', p_name, p_table;
  END;
END;
$$;

SELECT pg_temp.waitlist_add_check('waitlist_entries', 'waitlist_entries_email_normalized_check', 'email = lower(btrim(email))');
SELECT pg_temp.waitlist_add_check('waitlist_entries', 'waitlist_entries_email_length_check', 'char_length(email) <= 254');
SELECT pg_temp.waitlist_add_check('waitlist_entries', 'waitlist_entries_name_length_check', 'char_length(name) <= 100');
SELECT pg_temp.waitlist_add_check('waitlist_entries', 'waitlist_entries_role_check',
  'role IS NULL OR role IN (''Filmmaker'', ''Studio'', ''Agency'', ''Other'')');
SELECT pg_temp.waitlist_add_check('waitlist_entries', 'waitlist_entries_admin_note_length_check', 'char_length(admin_note) <= 1000');
SELECT pg_temp.waitlist_add_check('waitlist_entries', 'waitlist_entries_status_check',
  'status IN (''pending'', ''invited'', ''registered'', ''rejected'')');
SELECT pg_temp.waitlist_add_check('waitlist_broadcasts', 'waitlist_broadcasts_subject_length_check', 'char_length(subject) <= 150');
SELECT pg_temp.waitlist_add_check('waitlist_broadcasts', 'waitlist_broadcasts_body_length_check', 'char_length(body) <= 10000');

-- ---------------------------------------------------------------------------
-- 4. Exposure: browsers never read these tables
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Platform admins can view waitlist entries" ON public.waitlist_entries;

REVOKE ALL ON TABLE
  public.waitlist_entries, public.waitlist_messages, public.waitlist_broadcasts, public.waitlist_signup_allowances
FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.waitlist_entries, public.waitlist_messages, public.waitlist_broadcasts, public.waitlist_signup_allowances
TO service_role;

-- Nothing calls it (the server computes positions), and it ignored who asked.
DROP FUNCTION IF EXISTS public.get_waitlist_position(uuid);

-- ---------------------------------------------------------------------------
-- 5. Settings read from the database
-- ---------------------------------------------------------------------------
-- An integer from site_settings "waitlist", or the default when it's missing or isn't a number.
CREATE OR REPLACE FUNCTION public.waitlist_setting_int(p_name text, p_default integer)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT CASE WHEN jsonb_typeof(s.value -> p_name) = 'number' THEN (s.value ->> p_name)::numeric::integer END
    FROM public.site_settings AS s WHERE s.key = 'waitlist'
  ), p_default)
$$;

-- ---------------------------------------------------------------------------
-- 6. Joining: no credit, no consent
-- ---------------------------------------------------------------------------
-- Adds an address once. The referrer and the points are remembered and only credited when this
-- address is confirmed. created = false when the address was already there: nothing is changed.
-- Raises waitlist_busy when too many people joined in the last hour (a cap that holds even when
-- the rate limiter is down).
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
  PERFORM pg_advisory_xact_lock(hashtextextended('waitlist:' || v_key, 0));

  IF NOT EXISTS (SELECT 1 FROM public.waitlist_entries AS w WHERE w.email = v_email)
     AND (SELECT count(*) FROM public.waitlist_entries AS w WHERE w.created_at > now() - interval '1 hour')
         >= public.waitlist_setting_int('joinsPerHourCap', 500) THEN
    RAISE EXCEPTION 'waitlist_busy' USING ERRCODE = 'P0001';
  END IF;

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
    (email, email_key, name, role, company_size, referral_code, referred_by_id, referral_points, status, priority_score)
  VALUES
    (v_email, v_key, left(NULLIF(btrim(p_name), ''), 100), NULLIF(btrim(p_role), ''), NULLIF(btrim(p_company_size), ''),
     v_code, v_referrer, CASE WHEN v_referrer IS NULL THEN 0 ELSE GREATEST(p_points, 0) END, 'pending', 0)
  ON CONFLICT (email) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN QUERY SELECT w.id, false FROM public.waitlist_entries AS w WHERE w.email = v_email;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_id, true;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Confirming
-- ---------------------------------------------------------------------------
-- Stores the hash of the link about to be emailed. A new one replaces the old. False when the
-- person is confirmed already (or gone, or rejected): nothing to confirm.
CREATE OR REPLACE FUNCTION public.waitlist_set_confirm_token(p_entry_id uuid, p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w
  SET confirm_token_hash = p_token_hash, updated_at = now()
  WHERE w.id = p_entry_id AND w.confirmed_at IS NULL AND w.status <> 'rejected';
  RETURN FOUND;
END;
$$;

-- Confirms the address the link was emailed to: consent, then the referral credit, once. Opening
-- the link again changes nothing and returns already_confirmed = true. No row: unknown token.
CREATE OR REPLACE FUNCTION public.waitlist_confirm(p_token_hash text)
RETURNS TABLE (entry_id uuid, "position" bigint, referral_code text, already_confirmed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_entry public.waitlist_entries;
  v_already boolean;
  v_credited integer;
  v_position bigint;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash = '' THEN RETURN; END IF;

  SELECT * INTO v_entry FROM public.waitlist_entries AS w
  WHERE w.confirm_token_hash = p_token_hash AND w.status <> 'rejected'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  v_already := v_entry.confirmed_at IS NOT NULL;
  IF NOT v_already THEN
    UPDATE public.waitlist_entries AS w
    SET confirmed_at = now(), consent_at = COALESCE(w.consent_at, now()), updated_at = now()
    WHERE w.id = v_entry.id;

    IF v_entry.referred_by_id IS NOT NULL AND v_entry.referral_credited_at IS NULL AND v_entry.referral_points > 0 THEN
      UPDATE public.waitlist_entries AS r
      SET referral_count = r.referral_count + 1,
          priority_score = r.priority_score + v_entry.referral_points,
          updated_at = now()
      WHERE r.id = v_entry.referred_by_id
        AND r.status <> 'rejected'
        AND r.email_key IS DISTINCT FROM v_entry.email_key
        AND r.referral_count < public.waitlist_setting_int('referralCap', 25);
      GET DIAGNOSTICS v_credited = ROW_COUNT;
      IF v_credited > 0 THEN
        UPDATE public.waitlist_entries AS w SET referral_credited_at = now() WHERE w.id = v_entry.id;
      END IF;
    END IF;
  END IF;

  SELECT CASE WHEN w.status = 'pending' THEN (
           SELECT count(*) + 1 FROM public.waitlist_entries AS a
           WHERE a.status = 'pending'
             AND (a.priority_score > w.priority_score
                  OR (a.priority_score = w.priority_score AND a.created_at < w.created_at))
         ) END
  INTO v_position
  FROM public.waitlist_entries AS w WHERE w.id = v_entry.id;

  RETURN QUERY SELECT v_entry.id, v_position, v_entry.referral_code::text, v_already;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Taking the referral credit back
-- ---------------------------------------------------------------------------
-- When an entry that earned its referrer points is rejected or deleted, the referrer loses them.
CREATE OR REPLACE FUNCTION public.waitlist_reverse_referral()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.referral_credited_at IS NULL OR OLD.referred_by_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' AND NOT (NEW.status = 'rejected' AND OLD.status <> 'rejected') THEN
    RETURN NEW;
  END IF;

  UPDATE public.waitlist_entries AS r
  SET referral_count = GREATEST(r.referral_count - 1, 0),
      priority_score = GREATEST(r.priority_score - OLD.referral_points, 0),
      updated_at = now()
  WHERE r.id = OLD.referred_by_id;

  IF TG_OP = 'UPDATE' THEN
    -- Restoring the entry later doesn't give the points back.
    UPDATE public.waitlist_entries AS w SET referral_credited_at = NULL WHERE w.id = NEW.id;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS waitlist_reverse_referral ON public.waitlist_entries;
CREATE TRIGGER waitlist_reverse_referral
  AFTER DELETE OR UPDATE OF status ON public.waitlist_entries
  FOR EACH ROW EXECUTE FUNCTION public.waitlist_reverse_referral();

-- ---------------------------------------------------------------------------
-- 9. Queueing
-- ---------------------------------------------------------------------------
-- The email that carries the confirmation link (or, once confirmed, the place in the queue). At
-- most one a day and five in 30 days per person; none for unsubscribed, rejected or registered
-- people. The answer is true only when something was queued. p_consent is ignored: only
-- confirming gives consent.
CREATE OR REPLACE FUNCTION public.waitlist_queue_confirmation(p_email text, p_consent boolean DEFAULT false)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT w.id INTO v_id FROM public.waitlist_entries AS w
  WHERE w.email = lower(btrim(p_email))
    AND w.unsubscribed_at IS NULL
    AND w.status NOT IN ('rejected', 'registered');
  IF v_id IS NULL THEN RETURN false; END IF;

  IF (SELECT count(*) FROM public.waitlist_messages AS m
      WHERE m.entry_id = v_id AND m.kind = 'confirmation' AND m.created_at > now() - interval '30 days') >= 5 THEN
    RETURN false;
  END IF;

  INSERT INTO public.waitlist_messages (entry_id, kind, round)
  VALUES (v_id, 'confirmation', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'))
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  RETURN FOUND;
END;
$$;

-- Cohort invites (the next N in the queue, by role) only pick confirmed people. Invites by id,
-- which an admin chooses one by one, work for anyone.
CREATE OR REPLACE FUNCTION public.waitlist_queue_invites(
  p_ids uuid[] DEFAULT NULL, p_limit integer DEFAULT 0, p_role text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  WITH picked AS (
    SELECT w.id FROM public.waitlist_entries AS w
    WHERE w.status = 'pending'
      AND (p_ids IS NULL OR w.id = ANY (p_ids))
      AND (p_ids IS NOT NULL OR w.confirmed_at IS NOT NULL)
      AND (p_role IS NULL OR w.role = p_role)
    ORDER BY w.priority_score DESC, w.created_at
    LIMIT CASE WHEN p_ids IS NULL THEN LEAST(GREATEST(p_limit, 0), 500) ELSE 500 END
    FOR UPDATE SKIP LOCKED
  ), invited AS (
    UPDATE public.waitlist_entries AS w
    SET status = 'invited', invited_at = now(), invite_count = w.invite_count + 1, invite_expires_at = NULL,
        invite_token_hash = NULL, reminder_token_hash = NULL, updated_at = now()
    FROM picked WHERE w.id = picked.id
    RETURNING w.id, w.invite_count
  ), queued AS (
    INSERT INTO public.waitlist_messages (entry_id, kind, round)
    SELECT i.id, 'invite', i.invite_count::text FROM invited AS i
    ON CONFLICT (entry_id, kind, round) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM queued;
  RETURN v_count;
END;
$$;

-- Invites that expire within p_days get one reminder each, if the person confirmed.
CREATE OR REPLACE FUNCTION public.waitlist_queue_reminders(p_days integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_days <= 0 THEN RETURN 0; END IF;
  INSERT INTO public.waitlist_messages (entry_id, kind, round)
  SELECT w.id, 'reminder', w.invite_count::text FROM public.waitlist_entries AS w
  WHERE w.status = 'invited' AND w.unsubscribed_at IS NULL AND w.confirmed_at IS NOT NULL
    AND w.invite_expires_at > now() AND w.invite_expires_at <= now() + make_interval(days => p_days)
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. Sending: the outbox also says whether the person confirmed
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.waitlist_claim_due_messages(integer);
CREATE FUNCTION public.waitlist_claim_due_messages(p_limit integer DEFAULT 25)
RETURNS TABLE (
  message_id uuid, kind text, attempts integer, entry_id uuid, email text, name text, status text,
  referral_code text, queue_position bigint, unsubscribe_token uuid, invite_expires_at timestamptz,
  subject text, body text, confirmed_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  -- No longer wanted.
  UPDATE public.waitlist_messages AS m SET state = 'cancelled'
  FROM public.waitlist_entries AS w
  WHERE w.id = m.entry_id AND m.state = 'queued' AND (
    (m.kind IN ('confirmation', 'reminder', 'broadcast') AND w.unsubscribed_at IS NOT NULL)
    OR (m.kind IN ('reminder', 'broadcast') AND w.confirmed_at IS NULL)
    OR (m.kind IN ('invite', 'reminder') AND (w.status <> 'invited' OR m.round <> w.invite_count::text))
    OR (m.kind = 'reminder' AND COALESCE(w.invite_expires_at, '-infinity'::timestamptz) <= now())
    OR w.status = 'rejected'
  );
  -- The last attempt never reported back.
  UPDATE public.waitlist_messages AS m
  SET state = 'failed', last_error = COALESCE(m.last_error, 'Sending was interrupted.')
  WHERE m.state = 'sending' AND m.attempts >= 5 AND m.next_attempt_at <= now();

  RETURN QUERY
  WITH due AS (
    SELECT m.id FROM public.waitlist_messages AS m
    WHERE m.state IN ('queued', 'sending') AND m.next_attempt_at <= now() AND m.attempts < 5
    ORDER BY (m.kind = 'broadcast'), m.next_attempt_at
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.waitlist_messages AS m
    SET state = 'sending', attempts = m.attempts + 1, next_attempt_at = now() + interval '10 minutes'
    FROM due WHERE m.id = due.id
    RETURNING m.*
  )
  SELECT c.id, c.kind, c.attempts, w.id, w.email::text, w.name, w.status::text, w.referral_code::text,
    CASE WHEN w.status = 'pending' THEN (
      SELECT count(*) + 1 FROM public.waitlist_entries AS a
      WHERE a.status = 'pending'
        AND (a.priority_score > w.priority_score
             OR (a.priority_score = w.priority_score AND a.created_at < w.created_at))
    ) END,
    w.unsubscribe_token, w.invite_expires_at, b.subject, b.body, w.confirmed_at
  FROM claimed AS c
  JOIN public.waitlist_entries AS w ON w.id = c.entry_id
  LEFT JOIN public.waitlist_broadcasts AS b ON b.id = c.broadcast_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 11. Broadcast audiences: confirmed people only
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_waitlist_audience(p_status text, p_role text)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*) FROM public.waitlist_entries AS w
  WHERE w.unsubscribed_at IS NULL AND w.status <> 'rejected' AND w.confirmed_at IS NOT NULL
    AND (p_status = 'all' OR w.status = p_status) AND (p_role IS NULL OR w.role = p_role)
$$;

CREATE OR REPLACE FUNCTION public.admin_waitlist_start_broadcast(p_id uuid, p_expected bigint)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_b public.waitlist_broadcasts;
  v_count integer;
BEGIN
  SELECT * INTO v_b FROM public.waitlist_broadcasts AS b
  WHERE b.id = p_id AND b.state = 'draft' AND b.tested_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN -2; END IF;
  IF public.admin_waitlist_audience(v_b.audience_status, v_b.audience_role) <> p_expected THEN RETURN -1; END IF;
  INSERT INTO public.waitlist_messages (entry_id, kind, round, broadcast_id)
  SELECT w.id, 'broadcast', p_id::text, p_id FROM public.waitlist_entries AS w
  WHERE w.unsubscribed_at IS NULL AND w.status <> 'rejected' AND w.confirmed_at IS NOT NULL
    AND (v_b.audience_status = 'all' OR w.status = v_b.audience_status)
    AND (v_b.audience_role IS NULL OR w.role = v_b.audience_role)
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.waitlist_broadcasts AS b SET state = 'sending', started_at = now() WHERE b.id = p_id;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 12. Sign-up hook: closed when in doubt
-- ---------------------------------------------------------------------------
-- A workspace invitation lets an address in only while the inviting workspace has an active or
-- trialing subscription (subscriptions.workspace_id is unique).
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
    WHERE w.email = v_email AND w.status = 'invited' AND w.invite_expires_at > now()
  ) OR EXISTS (
    SELECT 1 FROM public.workspace_invitations AS i
    WHERE lower(i.email) = v_email AND i.status = 'pending' AND i.expires_at > now()
      AND EXISTS (
        SELECT 1 FROM public.subscriptions AS sub
        WHERE sub.workspace_id = i.workspace_id AND sub.status IN ('active', 'trialing')
      )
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
  RAISE WARNING 'waitlist_before_user_created failed, sign-up refused: %', SQLERRM;
  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Sign-up is unavailable right now. Please try again in a few minutes.'
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.waitlist_before_user_created(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.waitlist_before_user_created(jsonb) TO supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- 13. Retention
-- ---------------------------------------------------------------------------
-- Unconfirmed public sign-ups older than 30 days go; IP addresses and user agents older than 90
-- days are blanked; sent and cancelled messages older than 90 days go. Called by the scheduler.
CREATE OR REPLACE FUNCTION public.waitlist_purge()
RETURNS TABLE (entries_deleted integer, pii_cleared integer, messages_deleted integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_entries integer;
  v_pii integer;
  v_messages integer;
BEGIN
  DELETE FROM public.waitlist_entries AS w
  WHERE w.confirmed_at IS NULL AND w.status = 'pending' AND w.source = 'public'
    AND w.created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_entries = ROW_COUNT;

  UPDATE public.waitlist_entries AS w SET ip_address = NULL, user_agent = NULL
  WHERE w.created_at < now() - interval '90 days' AND (w.ip_address IS NOT NULL OR w.user_agent IS NOT NULL);
  GET DIAGNOSTICS v_pii = ROW_COUNT;

  DELETE FROM public.waitlist_messages AS m
  WHERE m.state IN ('sent', 'cancelled') AND m.created_at < now() - interval '90 days';
  GET DIAGNOSTICS v_messages = ROW_COUNT;

  RETURN QUERY SELECT v_entries, v_pii, v_messages;
END;
$$;

-- ---------------------------------------------------------------------------
-- 14. Access: service role only
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_fn regprocedure;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'waitlist_setting_int', 'waitlist_join', 'waitlist_set_confirm_token', 'waitlist_confirm',
      'waitlist_reverse_referral', 'waitlist_entries_set_email_key', 'waitlist_queue_confirmation',
      'waitlist_queue_invites', 'waitlist_queue_reminders', 'waitlist_claim_due_messages',
      'admin_waitlist_audience', 'admin_waitlist_start_broadcast', 'waitlist_purge')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END;
$$;
