-- One normalized email maps to one member email and at most one live
-- matrimonial profile. The owner of that profile can archive it and then
-- delete the live row. Existing duplicate rows are left in place.
-- This migration deletes a row only inside archive_and_delete_own_matrimonial_profile,
-- which runs when the signed-in owner asks to remove their own profile.

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS email text;

-- Signup creates a member before onboarding, with blank names. Match the
-- check from 20261202000001 so a new account is not rejected for an empty name.
ALTER TABLE public.members
  DROP CONSTRAINT IF EXISTS first_name_not_empty,
  DROP CONSTRAINT IF EXISTS last_name_not_empty;

ALTER TABLE public.members
  ADD CONSTRAINT first_name_not_empty
    CHECK (first_name IS NOT NULL AND (onboarding_completed = false OR first_name <> '')),
  ADD CONSTRAINT last_name_not_empty
    CHECK (last_name IS NOT NULL AND (onboarding_completed = false OR last_name <> ''));

-- contact_email and soft-delete columns are added by earlier migrations.
-- Keep this migration self-sufficient when a local database has not applied them yet.
ALTER TABLE public.matrimonial_profiles
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_first text := btrim(coalesce(NEW.raw_user_meta_data->>'first_name', ''));
  v_raw_last  text := btrim(coalesce(NEW.raw_user_meta_data->>'last_name', ''));
  v_first     text := CASE
    WHEN lower(v_raw_first) IN ('', 'member', 'pending', 'verification') THEN ''
    ELSE v_raw_first
  END;
  v_last      text := CASE
    WHEN lower(v_raw_last) IN ('', 'member', 'pending', 'verification') THEN ''
    ELSE v_raw_last
  END;
  v_email text := NULLIF(lower(btrim(coalesce(NEW.email, ''))), '');
BEGIN
  INSERT INTO public.members (user_id, first_name, last_name, email, onboarding_completed)
  VALUES (NEW.id, v_first, v_last, v_email, false)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Fill members.email from auth.users only when that normalized email is not
-- already stored on a different member. Does not rewrite colliding rows.
UPDATE public.members m
SET email = lower(btrim(u.email)), updated_at = now()
FROM auth.users u
WHERE u.id = m.user_id
  AND u.email IS NOT NULL
  AND btrim(u.email) <> ''
  AND (m.email IS NULL OR btrim(m.email) = '')
  AND NOT EXISTS (
    SELECT 1
    FROM public.members m2
    WHERE m2.id <> m.id
      AND lower(btrim(coalesce(m2.email, ''))) = lower(btrim(u.email))
  );

CREATE OR REPLACE FUNCTION public.reject_duplicate_member_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(NEW.email, '')));
BEGIN
  IF v_email = '' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND lower(btrim(coalesce(OLD.email, ''))) = v_email THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.members m
    WHERE m.id IS DISTINCT FROM NEW.id
      AND lower(btrim(coalesce(m.email, ''))) = v_email
  ) THEN
    RAISE EXCEPTION 'member email already exists' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reject_duplicate_member_email ON public.members;
CREATE TRIGGER trg_reject_duplicate_member_email
  BEFORE INSERT OR UPDATE ON public.members
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_duplicate_member_email();

REVOKE ALL ON FUNCTION public.reject_duplicate_member_email() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reject_duplicate_member_email() FROM anon;
REVOKE EXECUTE ON FUNCTION public.reject_duplicate_member_email() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.members
    WHERE user_id IS NOT NULL
    GROUP BY user_id
    HAVING count(*) > 1
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.members'::regclass
      AND c.contype = 'u'
      AND a.attname = 'user_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'members_user_id_unique'
  ) THEN
    CREATE UNIQUE INDEX members_user_id_unique ON public.members (user_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.reject_duplicate_live_matrimonial_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(NEW.contact_email, '')));
  v_member_email text := '';
BEGIN
  IF COALESCE(NEW.is_deleted, false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.is_deleted IS NOT DISTINCT FROM NEW.is_deleted
     AND OLD.member_id IS NOT DISTINCT FROM NEW.member_id
     AND lower(btrim(coalesce(OLD.contact_email, ''))) = v_email THEN
    RETURN NEW;
  END IF;

  IF v_email <> '' AND EXISTS (
    SELECT 1
    FROM public.matrimonial_profiles p
    WHERE p.id IS DISTINCT FROM NEW.id
      AND COALESCE(p.is_deleted, false) = false
      AND lower(btrim(coalesce(p.contact_email, ''))) = v_email
  ) THEN
    RAISE EXCEPTION 'matrimonial profile email already exists' USING ERRCODE = '23505';
  END IF;

  SELECT lower(btrim(coalesce(m.email, '')))
    INTO v_member_email
  FROM public.members m
  WHERE m.id = NEW.member_id;

  IF v_member_email <> '' AND EXISTS (
    SELECT 1
    FROM public.matrimonial_profiles p
    JOIN public.members m ON m.id = p.member_id
    WHERE p.id IS DISTINCT FROM NEW.id
      AND COALESCE(p.is_deleted, false) = false
      AND lower(btrim(coalesce(m.email, ''))) = v_member_email
  ) THEN
    RAISE EXCEPTION 'matrimonial profile email already exists' USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reject_duplicate_live_matrimonial_email ON public.matrimonial_profiles;
CREATE TRIGGER trg_reject_duplicate_live_matrimonial_email
  BEFORE INSERT OR UPDATE ON public.matrimonial_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_duplicate_live_matrimonial_email();

REVOKE ALL ON FUNCTION public.reject_duplicate_live_matrimonial_email() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reject_duplicate_live_matrimonial_email() FROM anon;
REVOKE EXECUTE ON FUNCTION public.reject_duplicate_live_matrimonial_email() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM (
      SELECT lower(btrim(contact_email)) AS email
      FROM public.matrimonial_profiles
      WHERE contact_email IS NOT NULL
        AND btrim(contact_email) <> ''
        AND COALESCE(is_deleted, false) = false
      GROUP BY 1
      HAVING count(*) > 1
    ) dupes
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_matrimonial_profiles_live_contact_email
      ON public.matrimonial_profiles (lower(btrim(contact_email)))
      WHERE contact_email IS NOT NULL
        AND btrim(contact_email) <> ''
        AND is_deleted = false;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.matrimonial_profiles_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_profile_id uuid NOT NULL,
  member_id uuid,
  contact_email text,
  owner_email text,
  archived_by uuid,
  archived_at timestamptz NOT NULL DEFAULT now(),
  profile jsonb NOT NULL
);

ALTER TABLE public.matrimonial_profiles_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "archive_select_none" ON public.matrimonial_profiles_archive;
DROP POLICY IF EXISTS "archive_insert_none" ON public.matrimonial_profiles_archive;
DROP POLICY IF EXISTS "archive_update_none" ON public.matrimonial_profiles_archive;
DROP POLICY IF EXISTS "archive_delete_none" ON public.matrimonial_profiles_archive;

CREATE POLICY "archive_select_none"
  ON public.matrimonial_profiles_archive
  FOR SELECT
  TO authenticated
  USING (false);

CREATE POLICY "archive_insert_none"
  ON public.matrimonial_profiles_archive
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE POLICY "archive_update_none"
  ON public.matrimonial_profiles_archive
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY "archive_delete_none"
  ON public.matrimonial_profiles_archive
  FOR DELETE
  TO authenticated
  USING (false);

CREATE OR REPLACE FUNCTION public.archive_and_delete_own_matrimonial_profile(p_profile_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_email text := '';
  v_claims text;
  v_row public.matrimonial_profiles%ROWTYPE;
  v_member_email text := '';
  v_member_user uuid;
  v_allowed boolean := false;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_email := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
  EXCEPTION
    WHEN undefined_function THEN
      v_email := '';
  END;

  IF v_email = '' THEN
    v_claims := nullif(current_setting('request.jwt.claims', true), '');
    IF v_claims IS NOT NULL THEN
      v_email := lower(btrim(coalesce(v_claims::jsonb ->> 'email', '')));
    END IF;
  END IF;

  SELECT * INTO v_row
  FROM public.matrimonial_profiles
  WHERE id = p_profile_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT m.user_id, lower(btrim(coalesce(m.email, '')))
    INTO v_member_user, v_member_email
  FROM public.members m
  WHERE m.id = v_row.member_id;

  IF v_member_user IS NOT NULL AND v_member_user = v_uid THEN
    v_allowed := true;
  ELSIF v_email <> '' AND v_member_email = v_email THEN
    v_allowed := true;
  ELSIF v_email <> '' AND lower(btrim(coalesce(v_row.contact_email, ''))) = v_email THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.matrimonial_profiles_archive (
    source_profile_id,
    member_id,
    contact_email,
    owner_email,
    archived_by,
    archived_at,
    profile
  ) VALUES (
    v_row.id,
    v_row.member_id,
    v_row.contact_email,
    NULLIF(v_email, ''),
    v_uid,
    now(),
    to_jsonb(v_row)
  );

  DELETE FROM public.matrimonial_profiles WHERE id = p_profile_id;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_and_delete_own_matrimonial_profile(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.archive_and_delete_own_matrimonial_profile(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.archive_and_delete_own_matrimonial_profile(uuid) TO authenticated;
