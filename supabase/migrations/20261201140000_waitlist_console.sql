-- ============================================================================
-- WAITLIST: emails and the admin console
--
-- An outbox for every waitlist email (confirmation, invite, reminder, broadcast), so none is lost
-- when a request ends and failures are retried and visible. Plus what Admin -> Waitlist needs.
-- A message is sent at least once: a crash between sending and recording it can repeat it.
-- Safe to re-run. Needs 20261201120000_waitlist_repair.sql. Service role only.
-- ============================================================================

ALTER TABLE public.waitlist_entries
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS admin_note text,
  ADD COLUMN IF NOT EXISTS consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz,
  ADD COLUMN IF NOT EXISTS unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS reminder_token_hash text;

COMMENT ON COLUMN public.waitlist_entries.reminder_token_hash IS
  'A reminder carries its own link, so the first email''s link keeps working too.';

CREATE UNIQUE INDEX IF NOT EXISTS waitlist_entries_unsubscribe_token_key ON public.waitlist_entries (unsubscribe_token);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_entries_reminder_token_hash_key ON public.waitlist_entries (reminder_token_hash);

CREATE TABLE IF NOT EXISTS public.waitlist_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL,
  body text NOT NULL,
  audience_status text NOT NULL CHECK (audience_status IN ('pending', 'invited', 'registered', 'all')),
  audience_role text,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'sending', 'cancelled')),
  tested_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.waitlist_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES public.waitlist_entries (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('confirmation', 'invite', 'reminder', 'broadcast')),
  -- One message per person, kind and round: the day, the invite's number, or the broadcast.
  round text NOT NULL,
  broadcast_id uuid REFERENCES public.waitlist_broadcasts (id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (entry_id, kind, round)
);
CREATE INDEX IF NOT EXISTS idx_waitlist_messages_due
  ON public.waitlist_messages (next_attempt_at) WHERE state IN ('queued', 'sending');
CREATE INDEX IF NOT EXISTS idx_waitlist_messages_broadcast ON public.waitlist_messages (broadcast_id);

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['waitlist_broadcasts', 'waitlist_messages'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', v_table);
    IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.%I', v_table);
      EXECUTE format('CREATE POLICY "Two-factor sign-in finished" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
        USING ((SELECT public.two_factor_satisfied())) WITH CHECK ((SELECT public.two_factor_satisfied()))', v_table);
    END IF;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- Queueing
-- ---------------------------------------------------------------------------

-- The confirmation (also the answer to "check my status"): at most one a day per person.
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
  WHERE lower(w.email) = lower(btrim(p_email)) AND w.status <> 'rejected';
  IF v_id IS NULL THEN RETURN false; END IF;
  IF p_consent THEN
    UPDATE public.waitlist_entries AS w SET consent_at = now() WHERE w.id = v_id AND w.consent_at IS NULL;
  END IF;
  INSERT INTO public.waitlist_messages (entry_id, kind, round)
  VALUES (v_id, 'confirmation', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'))
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  RETURN FOUND;
END;
$$;

-- Moves people from pending to invited and queues their email. By id, or the next p_limit in the
-- queue. The link is made when the email is sent, so only its hash is ever stored.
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

-- A new invite email. The old link works until the new one is sent.
CREATE OR REPLACE FUNCTION public.waitlist_queue_resend(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round integer;
BEGIN
  UPDATE public.waitlist_entries AS w
  SET invite_count = w.invite_count + 1, updated_at = now()
  WHERE w.id = p_id AND w.status = 'invited'
  RETURNING w.invite_count INTO v_round;
  IF v_round IS NULL THEN RETURN false; END IF;
  UPDATE public.waitlist_messages AS m SET state = 'cancelled'
  WHERE m.entry_id = p_id AND m.kind IN ('invite', 'reminder') AND m.state = 'queued';
  INSERT INTO public.waitlist_messages (entry_id, kind, round) VALUES (p_id, 'invite', v_round::text)
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  RETURN true;
END;
$$;

-- Invites that expire within p_days get one reminder each.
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
  WHERE w.status = 'invited' AND w.unsubscribed_at IS NULL
    AND w.invite_expires_at > now() AND w.invite_expires_at <= now() + make_interval(days => p_days)
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------

-- Hands over due messages, once each. A message someone started sending over ten minutes ago and
-- never finished is handed over again.
CREATE OR REPLACE FUNCTION public.waitlist_claim_due_messages(p_limit integer DEFAULT 25)
RETURNS TABLE (
  message_id uuid, kind text, attempts integer, entry_id uuid, email text, name text, status text,
  referral_code text, queue_position bigint, unsubscribe_token uuid, invite_expires_at timestamptz,
  subject text, body text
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
    (m.kind IN ('reminder', 'broadcast') AND w.unsubscribed_at IS NOT NULL)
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
    w.unsubscribe_token, w.invite_expires_at, b.subject, b.body
  FROM claimed AS c
  JOIN public.waitlist_entries AS w ON w.id = c.entry_id
  LEFT JOIN public.waitlist_broadcasts AS b ON b.id = c.broadcast_id;
END;
$$;

-- The attempt number guards against a slow first sender finishing over a second one.
CREATE OR REPLACE FUNCTION public.waitlist_finish_message(
  p_id uuid, p_attempt integer, p_ok boolean, p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.waitlist_messages AS m
  SET state = CASE WHEN p_ok THEN 'sent' WHEN m.attempts >= 5 THEN 'failed' ELSE 'queued' END,
      sent_at = CASE WHEN p_ok THEN now() END,
      last_error = CASE WHEN p_ok THEN NULL ELSE left(p_error, 500) END,
      next_attempt_at = now() + make_interval(mins => (2 ^ m.attempts)::integer)
  WHERE m.id = p_id AND m.state = 'sending' AND m.attempts = p_attempt
$$;

-- Stores the hash of the link about to be emailed. An invite starts its days now; a reminder adds
-- a second link without moving the date. False when they aren't invited any more.
CREATE OR REPLACE FUNCTION public.waitlist_set_link(
  p_entry_id uuid, p_token_hash text, p_days integer, p_reminder boolean DEFAULT false
)
RETURNS timestamptz
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.waitlist_entries AS w
  SET invite_token_hash = CASE WHEN p_reminder THEN w.invite_token_hash ELSE p_token_hash END,
      reminder_token_hash = CASE WHEN p_reminder THEN p_token_hash END,
      invite_expires_at = CASE WHEN p_reminder THEN w.invite_expires_at
                               ELSE now() + make_interval(days => LEAST(GREATEST(p_days, 1), 90)) END,
      updated_at = now()
  WHERE w.id = p_entry_id AND w.status = 'invited'
  RETURNING w.invite_expires_at
$$;

-- As before, and also by a reminder's link.
CREATE OR REPLACE FUNCTION public.waitlist_claim(p_token_hash text, p_email text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w
  SET status = 'registered', registered_at = now(), registered_user_id = p_user_id, updated_at = now()
  WHERE (w.invite_token_hash = p_token_hash OR w.reminder_token_hash = p_token_hash)
    AND w.status = 'invited'
    AND w.invite_expires_at > now()
    AND lower(w.email) = lower(btrim(p_email));
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.waitlist_unsubscribe(p_token uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.waitlist_entries AS w SET unsubscribed_at = COALESCE(w.unsubscribed_at, now())
  WHERE w.unsubscribe_token = p_token;
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------

-- revoke: invited -> pending. reject: pending or invited -> rejected. restore: rejected -> pending.
CREATE OR REPLACE FUNCTION public.admin_waitlist_set_status(p_ids uuid[], p_action text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  IF p_action NOT IN ('revoke', 'reject', 'restore') THEN RAISE EXCEPTION 'Unknown action %', p_action; END IF;
  WITH changed AS (
    UPDATE public.waitlist_entries AS w
    SET status = CASE WHEN p_action = 'reject' THEN 'rejected' ELSE 'pending' END,
        invite_token_hash = NULL, reminder_token_hash = NULL, invite_expires_at = NULL, updated_at = now()
    WHERE w.id = ANY (p_ids) AND w.status = ANY (CASE p_action
      WHEN 'revoke' THEN ARRAY['invited'] WHEN 'reject' THEN ARRAY['pending', 'invited'] ELSE ARRAY['rejected'] END)
    RETURNING w.id
  )
  SELECT array_agg(c.id) INTO v_ids FROM changed AS c;
  UPDATE public.waitlist_messages AS m SET state = 'cancelled'
  WHERE m.entry_id = ANY (v_ids) AND m.state = 'queued' AND (m.kind IN ('invite', 'reminder') OR p_action = 'reject');
  RETURN COALESCE(array_length(v_ids, 1), 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_waitlist(
  p_search text DEFAULT NULL, p_status text DEFAULT NULL, p_role text DEFAULT NULL, p_source text DEFAULT NULL,
  p_email_state text DEFAULT NULL, p_sort text DEFAULT 'queue', p_desc boolean DEFAULT false,
  p_limit integer DEFAULT 25, p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid, email text, name text, status text, role text, source text, referral_count integer,
  priority_score integer, queue_position bigint, created_at timestamptz, invited_at timestamptz,
  invite_expires_at timestamptz, registered_at timestamptz, registered_user_id uuid, unsubscribed_at timestamptz,
  admin_note text, referred_by_id uuid, referred_by_email text,
  email_kind text, email_state text, email_error text, total_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH ranked AS (
    SELECT w.id, row_number() OVER (ORDER BY w.priority_score DESC, w.created_at) AS pos
    FROM public.waitlist_entries AS w WHERE w.status = 'pending'
  ), listed AS (
    SELECT w.*, r.pos, ref.email AS ref_email, m.kind AS m_kind, m.state AS m_state, m.last_error AS m_error
    FROM public.waitlist_entries AS w
    LEFT JOIN ranked AS r ON r.id = w.id
    LEFT JOIN public.waitlist_entries AS ref ON ref.id = w.referred_by_id
    LEFT JOIN LATERAL (
      SELECT x.kind, x.state, x.last_error FROM public.waitlist_messages AS x
      WHERE x.entry_id = w.id AND x.state <> 'cancelled' ORDER BY x.created_at DESC LIMIT 1
    ) AS m ON true
    WHERE (p_search IS NULL OR w.id::text = p_search
           OR position(lower(p_search) IN lower(w.email)) > 0 OR position(lower(p_search) IN lower(COALESCE(w.name, ''))) > 0)
      AND (p_status IS NULL OR w.status = p_status
           OR (p_status = 'expired' AND w.status = 'invited' AND w.invite_expires_at <= now()))
      AND (p_role IS NULL OR w.role = p_role)
      AND (p_source IS NULL OR w.source = p_source)
      AND (p_email_state IS NULL OR m.state = p_email_state)
  )
  SELECT l.id, l.email::text, l.name, l.status::text, l.role::text, l.source, l.referral_count, l.priority_score,
    l.pos, l.created_at, l.invited_at, l.invite_expires_at, l.registered_at, l.registered_user_id, l.unsubscribed_at,
    l.admin_note, l.referred_by_id, l.ref_email::text, l.m_kind, l.m_state, l.m_error, count(*) OVER ()
  FROM listed AS l
  ORDER BY
    CASE WHEN p_sort = 'queue' AND NOT p_desc THEN l.pos END ASC NULLS LAST,
    CASE WHEN p_sort = 'queue' AND p_desc THEN l.pos END DESC NULLS LAST,
    CASE WHEN p_sort = 'email' AND NOT p_desc THEN l.email END ASC,
    CASE WHEN p_sort = 'email' AND p_desc THEN l.email END DESC,
    CASE WHEN p_sort = 'referrals' AND NOT p_desc THEN l.referral_count END ASC,
    CASE WHEN p_sort = 'referrals' AND p_desc THEN l.referral_count END DESC,
    CASE WHEN p_sort = 'created_at' AND NOT p_desc THEN l.created_at END ASC,
    CASE WHEN p_sort = 'invited_at' AND NOT p_desc THEN l.invited_at END ASC NULLS LAST,
    CASE WHEN p_sort = 'invited_at' AND p_desc THEN l.invited_at END DESC NULLS LAST,
    l.created_at DESC, l.id
  LIMIT LEAST(GREATEST(p_limit, 1), 1000) OFFSET GREATEST(p_offset, 0)
$$;

DROP FUNCTION IF EXISTS public.admin_waitlist_stats();
CREATE FUNCTION public.admin_waitlist_stats()
RETURNS TABLE (
  total bigint, pending bigint, invited bigint, registered bigint, rejected bigint, unsubscribed bigint,
  joined_7d bigint, expired_invites bigint, ever_invited bigint, invites_used bigint, failed_emails bigint, queued_emails bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*),
         count(*) FILTER (WHERE status = 'pending'),
         count(*) FILTER (WHERE status = 'invited'),
         count(*) FILTER (WHERE status = 'registered'),
         count(*) FILTER (WHERE status = 'rejected'),
         count(*) FILTER (WHERE unsubscribed_at IS NOT NULL),
         count(*) FILTER (WHERE created_at > now() - interval '7 days'),
         count(*) FILTER (WHERE status = 'invited' AND invite_expires_at <= now()),
         count(*) FILTER (WHERE invite_count > 0),
         count(*) FILTER (WHERE invite_count > 0 AND status = 'registered'),
         (SELECT count(*) FROM public.waitlist_messages WHERE state = 'failed'),
         (SELECT count(*) FROM public.waitlist_messages WHERE state IN ('queued', 'sending'))
  FROM public.waitlist_entries
$$;

-- Failed messages go out again, with a fresh set of attempts.
CREATE OR REPLACE FUNCTION public.admin_waitlist_retry_failed()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.waitlist_messages AS m SET state = 'queued', attempts = 0, next_attempt_at = now()
  WHERE m.state = 'failed'
    AND NOT EXISTS (SELECT 1 FROM public.waitlist_broadcasts AS b WHERE b.id = m.broadcast_id AND b.state = 'cancelled');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_waitlist_audience(p_status text, p_role text)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*) FROM public.waitlist_entries AS w
  WHERE w.unsubscribed_at IS NULL AND w.status <> 'rejected'
    AND (p_status = 'all' OR w.status = p_status) AND (p_role IS NULL OR w.role = p_role)
$$;

-- Starts a tested draft, if the audience is still the size the admin typed. Returns recipients, or
-- -1 when the size changed, or -2 when it isn't a tested draft.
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
  WHERE w.unsubscribed_at IS NULL AND w.status <> 'rejected'
    AND (v_b.audience_status = 'all' OR w.status = v_b.audience_status)
    AND (v_b.audience_role IS NULL OR w.role = v_b.audience_role)
  ON CONFLICT (entry_id, kind, round) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.waitlist_broadcasts AS b SET state = 'sending', started_at = now() WHERE b.id = p_id;
  RETURN v_count;
END;
$$;

-- Returns how many people won't get it; -1 when it isn't being sent.
CREATE OR REPLACE FUNCTION public.admin_waitlist_cancel_broadcast(p_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.waitlist_broadcasts AS b SET state = 'cancelled' WHERE b.id = p_id AND b.state = 'sending';
  IF NOT FOUND THEN RETURN -1; END IF;
  UPDATE public.waitlist_messages AS m SET state = 'cancelled' WHERE m.broadcast_id = p_id AND m.state = 'queued';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_waitlist_broadcasts()
RETURNS TABLE (
  id uuid, subject text, body text, audience_status text, audience_role text, state text, tested_at timestamptz,
  created_at timestamptz, started_at timestamptz, audience bigint, queued bigint, sent bigint, failed bigint, cancelled bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.id, b.subject, b.body, b.audience_status, b.audience_role, b.state, b.tested_at, b.created_at, b.started_at,
    CASE WHEN b.state = 'draft' THEN public.admin_waitlist_audience(b.audience_status, b.audience_role) ELSE count(m.id) END,
    count(m.id) FILTER (WHERE m.state IN ('queued', 'sending')),
    count(m.id) FILTER (WHERE m.state = 'sent'),
    count(m.id) FILTER (WHERE m.state = 'failed'),
    count(m.id) FILTER (WHERE m.state = 'cancelled')
  FROM public.waitlist_broadcasts AS b
  LEFT JOIN public.waitlist_messages AS m ON m.broadcast_id = b.id
  GROUP BY b.id ORDER BY b.created_at DESC LIMIT 50
$$;

-- ---------------------------------------------------------------------------
-- Access: service role only
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_fn regprocedure;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'waitlist_queue_confirmation', 'waitlist_queue_invites', 'waitlist_queue_resend', 'waitlist_queue_reminders',
      'waitlist_claim_due_messages', 'waitlist_finish_message', 'waitlist_set_link', 'waitlist_claim',
      'waitlist_unsubscribe', 'admin_waitlist_set_status', 'admin_list_waitlist', 'admin_waitlist_stats',
      'admin_waitlist_retry_failed', 'admin_waitlist_audience', 'admin_waitlist_start_broadcast',
      'admin_waitlist_cancel_broadcast', 'admin_list_waitlist_broadcasts')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END;
$$;
