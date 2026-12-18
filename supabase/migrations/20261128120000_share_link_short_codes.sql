-- ============================================================================
-- SHARE LINKS: short codes
-- Date: 2026-11-28
--
-- Every live share link gets a short code, the key of its short URL (/r/<code>). The code is
-- an alias for the link's token that only the rate-limited short-link route accepts: the room,
-- its actions and its downloads still need the token.
--
-- The code is set by trigger only (a value a client sends is ignored on insert and refused on
-- update), changes whenever the token changes ("New URL" on the link, or on the delivery
-- through the primary-link mirror), and is never issued twice: replaced codes and the codes of
-- hard-deleted links stay in share_link_retired_codes.
--
-- Needs 20261116120000_share_links.sql only. It works with or without
-- 20261116150000_two_factor_sign_in.sql and 20261119120000_share_links_soft_delete.sql, and
-- whichever of them is applied later.
-- Plan: plans/short-links-implementation-plan-2026-11-22.md. Safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Codes that no longer open anything: never issued again
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.share_link_retired_codes (
  code       text PRIMARY KEY,
  reason     text NOT NULL CHECK (reason IN ('rotated', 'link_deleted')),
  retired_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.share_link_retired_codes IS
  'Short codes that no longer open anything, kept so a code is never issued twice. Server only.';

ALTER TABLE public.share_link_retired_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.share_link_retired_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.share_link_retired_codes TO service_role;

-- Every table with RLS carries this policy (20261116150000_two_factor_sign_in.sql). Before that
-- migration is applied there's no function to check, and no one but the server can read this table
-- anyway; applying it later adds the policy here too, with every other table.
DO $$
BEGIN
  IF to_regprocedure('public.two_factor_satisfied()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Two-factor sign-in finished" ON public.share_link_retired_codes;
    CREATE POLICY "Two-factor sign-in finished" ON public.share_link_retired_codes
      AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.two_factor_satisfied()))
      WITH CHECK ((SELECT public.two_factor_satisfied()));
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. The code. Unique before the backfill, so the generator's lookups use the index.
-- ---------------------------------------------------------------------------
ALTER TABLE public.share_links ADD COLUMN IF NOT EXISTS short_code text;

COMMENT ON COLUMN public.share_links.short_code IS
  'Key of the short URL (/r/<code>), an alias for token. Set by trigger only; rotates with the token.';

CREATE UNIQUE INDEX IF NOT EXISTS share_links_short_code_key ON public.share_links (short_code);

-- ---------------------------------------------------------------------------
-- 3. Making codes: from a CSPRNG, unbiased, never one in use or retired
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.share_link_code_is_free(p_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.share_links l WHERE l.short_code = p_code)
     AND NOT EXISTS (SELECT 1 FROM public.share_link_retired_codes r WHERE r.code = p_code)
$$;
REVOKE ALL ON FUNCTION public.share_link_code_is_free(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.new_share_link_code(p_length integer DEFAULT 10)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = public, pg_temp
AS $$
DECLARE
  -- 56 characters: no 0/O, 1/I/l or o. Same as SHORT_CODE_PATTERN in core/entities/share-link.ts.
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  v_bytes bytea;
  v_byte integer;
  v_code text;
BEGIN
  IF p_length IS NULL OR p_length NOT BETWEEN 8 AND 12 THEN
    RAISE EXCEPTION 'A short code must be 8 to 12 characters' USING ERRCODE = '22023';
  END IF;

  FOR attempt IN 1..5 LOOP
    v_code := '';
    WHILE char_length(v_code) < p_length LOOP
      v_bytes := extensions.gen_random_bytes(32);
      FOR i IN 0..31 LOOP
        v_byte := get_byte(v_bytes, i);
        -- Only bytes below 224 (4 x 56), so every character is equally likely.
        IF v_byte < 224 THEN
          v_code := v_code || substr(alphabet, (v_byte % 56) + 1, 1);
          EXIT WHEN char_length(v_code) = p_length;
        END IF;
      END LOOP;
    END LOOP;

    IF public.share_link_code_is_free(v_code) THEN
      RETURN v_code;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Could not make a unique short code' USING ERRCODE = '23505';
END;
$$;
REVOKE ALL ON FUNCTION public.new_share_link_code(integer) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. One trigger owns the code. SECURITY DEFINER: members may write links (row-level
--    security), but they can't read the retired codes the generator checks.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.manage_share_link_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.short_code := public.new_share_link_code();
  ELSIF NEW.token IS DISTINCT FROM OLD.token THEN
    IF OLD.short_code IS NOT NULL THEN
      INSERT INTO public.share_link_retired_codes (code, reason)
      VALUES (OLD.short_code, 'rotated')
      ON CONFLICT (code) DO NOTHING;
    END IF;
    NEW.short_code := public.new_share_link_code();
  ELSIF OLD.short_code IS NULL THEN
    -- A link from before this migration (the backfill below), or one written with triggers off.
    NEW.short_code := public.new_share_link_code();
  ELSIF NEW.short_code IS DISTINCT FROM OLD.short_code THEN
    RAISE EXCEPTION 'A short code can''t be changed by hand' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.manage_share_link_code() FROM PUBLIC, anon, authenticated;

-- Named to run after trg_guard_deleted_share_link and trg_guard_share_link (alphabetical order).
DROP TRIGGER IF EXISTS trg_manage_share_link_code ON public.share_links;
CREATE TRIGGER trg_manage_share_link_code
  BEFORE INSERT OR UPDATE ON public.share_links
  FOR EACH ROW EXECUTE FUNCTION public.manage_share_link_code();

-- ---------------------------------------------------------------------------
-- 5. A hard delete (the delivery or workspace went) keeps the code out of circulation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.retire_deleted_share_link_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.short_code IS NOT NULL THEN
    INSERT INTO public.share_link_retired_codes (code, reason)
    VALUES (OLD.short_code, 'link_deleted')
    ON CONFLICT (code) DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.retire_deleted_share_link_code() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_retire_deleted_share_link_code ON public.share_links;
CREATE TRIGGER trg_retire_deleted_share_link_code
  BEFORE DELETE ON public.share_links
  FOR EACH ROW EXECUTE FUNCTION public.retire_deleted_share_link_code();

-- ---------------------------------------------------------------------------
-- 6. Backfill live links through the trigger. Soft-deleted links never had a code and never
--    open again, so they're skipped (their guard refuses any update); without the soft-delete
--    migration there are none. The primary-link mirror doesn't fire for short_code, so no
--    delivery row changes, and updated_at stays as it was.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'share_links' AND column_name = 'deleted_at'
  ) THEN
    UPDATE public.share_links
    SET updated_at = updated_at
    WHERE short_code IS NULL AND deleted_at IS NULL;
  ELSE
    UPDATE public.share_links
    SET updated_at = updated_at
    WHERE short_code IS NULL;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. The shape. NULL stays allowed: a row written with triggers off keeps its long link until
--    its next update gives it a code.
-- ---------------------------------------------------------------------------
ALTER TABLE public.share_links DROP CONSTRAINT IF EXISTS share_links_short_code_shape;
ALTER TABLE public.share_links ADD CONSTRAINT share_links_short_code_shape
  CHECK (short_code IS NULL OR short_code ~ '^[2-9A-HJ-NP-Za-km-np-z]{8,12}$');
