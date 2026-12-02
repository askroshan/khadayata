-- Single Source of Truth for Member Names (`public.members`).
-- Non-destructive migration (no row deletions):
--   1. Allow empty `first_name` / `last_name` on `onboarding_completed = false` rows so
--      invites never have to fabricate `'Member' 'Member'` or `'Pending' 'Verification'`.
--   2. Update `handle_new_user()` to copy real non-placeholder names from
--      `NEW.raw_user_meta_data` when present, defaulting to `''`.
--   3. Reconcile existing placeholder rows non-destructively from `auth.users`
--      metadata and `public.family_invitations`, then clear leftover stubs on
--      `onboarding_completed = false` rows.

ALTER TABLE public.members
  DROP CONSTRAINT IF EXISTS first_name_not_empty,
  DROP CONSTRAINT IF EXISTS last_name_not_empty;

ALTER TABLE public.members
  ADD CONSTRAINT first_name_not_empty
    CHECK (first_name IS NOT NULL AND (onboarding_completed = false OR first_name <> '')),
  ADD CONSTRAINT last_name_not_empty
    CHECK (last_name IS NOT NULL AND (onboarding_completed = false OR last_name <> ''));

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
BEGIN
  INSERT INTO public.members (user_id, first_name, last_name)
  VALUES (NEW.id, v_first, v_last)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;

-- 1. Backfill real non-placeholder names from auth.users.raw_user_meta_data onto public.members
UPDATE public.members m
SET
  first_name = CASE
    WHEN lower(btrim(coalesce(m.first_name, ''))) IN ('', 'member', 'pending', 'verification')
      AND lower(btrim(coalesce(u.raw_user_meta_data->>'first_name', ''))) NOT IN ('', 'member', 'pending', 'verification')
    THEN btrim(u.raw_user_meta_data->>'first_name')
    ELSE m.first_name
  END,
  last_name = CASE
    WHEN lower(btrim(coalesce(m.last_name, ''))) IN ('', 'member', 'pending', 'verification')
      AND lower(btrim(coalesce(u.raw_user_meta_data->>'last_name', ''))) NOT IN ('', 'member', 'pending', 'verification')
    THEN btrim(u.raw_user_meta_data->>'last_name')
    ELSE m.last_name
  END,
  updated_at = now()
FROM auth.users u
WHERE u.id = m.user_id
  AND (
    (
      lower(btrim(coalesce(m.first_name, ''))) IN ('', 'member', 'pending', 'verification')
      AND lower(btrim(coalesce(u.raw_user_meta_data->>'first_name', ''))) NOT IN ('', 'member', 'pending', 'verification')
    )
    OR (
      lower(btrim(coalesce(m.last_name, ''))) IN ('', 'member', 'pending', 'verification')
      AND lower(btrim(coalesce(u.raw_user_meta_data->>'last_name', ''))) NOT IN ('', 'member', 'pending', 'verification')
    )
  );

-- 2. Backfill real names from family_invitations.invitee_name onto remaining placeholder rows
WITH matched_invites AS (
  SELECT DISTINCT ON (m.id)
    m.id AS member_id,
    split_part(btrim(fi.invitee_name), ' ', 1) AS parsed_first,
    CASE
      WHEN position(' ' IN btrim(fi.invitee_name)) > 0
      THEN btrim(substring(btrim(fi.invitee_name) FROM position(' ' IN btrim(fi.invitee_name)) + 1))
      ELSE ''
    END AS parsed_last
  FROM public.members m
  LEFT JOIN auth.users u ON u.id = m.user_id
  JOIN public.family_invitations fi
    ON fi.accepted_by_member_id = m.id
    OR (
      fi.invitee_email IS NOT NULL
      AND u.email IS NOT NULL
      AND lower(btrim(fi.invitee_email)) = lower(btrim(u.email))
    )
  WHERE fi.invitee_name IS NOT NULL
    AND btrim(fi.invitee_name) <> ''
    AND lower(split_part(btrim(fi.invitee_name), ' ', 1)) NOT IN ('', 'member', 'pending', 'verification')
    AND lower(btrim(coalesce(m.first_name, ''))) IN ('', 'member', 'pending', 'verification')
    AND lower(btrim(coalesce(m.last_name, ''))) IN ('', 'member', 'pending', 'verification')
  ORDER BY m.id, fi.created_at DESC
)
UPDATE public.members m
SET
  first_name = mi.parsed_first,
  last_name = CASE
    WHEN lower(btrim(mi.parsed_last)) IN ('', 'member', 'pending', 'verification') THEN ''
    ELSE mi.parsed_last
  END,
  updated_at = now()
FROM matched_invites mi
WHERE m.id = mi.member_id;

-- 3. Clear remaining fake placeholder strings on non-onboarded rows
UPDATE public.members m
SET
  first_name = CASE
    WHEN lower(btrim(coalesce(m.first_name, ''))) IN ('member', 'verification')
      OR (
        lower(btrim(coalesce(m.first_name, ''))) = 'pending'
        AND lower(btrim(coalesce(m.last_name, ''))) IN ('', 'member', 'verification')
      )
    THEN ''
    ELSE m.first_name
  END,
  last_name = CASE
    WHEN lower(btrim(coalesce(m.last_name, ''))) IN ('member', 'verification')
    THEN ''
    ELSE m.last_name
  END,
  updated_at = now()
WHERE m.onboarding_completed = false
  AND (
    lower(btrim(coalesce(m.first_name, ''))) IN ('member', 'verification')
    OR (
      lower(btrim(coalesce(m.first_name, ''))) = 'pending'
      AND lower(btrim(coalesce(m.last_name, ''))) IN ('', 'member', 'verification')
    )
    OR lower(btrim(coalesce(m.last_name, ''))) IN ('member', 'verification')
  );
