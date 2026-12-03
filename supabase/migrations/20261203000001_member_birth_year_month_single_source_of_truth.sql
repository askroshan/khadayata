-- Single source of truth for member birth year/month vs full date of birth on public.members.
-- Preserves partial birth info (Year Born only, or Year + Month) without fabricating -01-01 dates.

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS birth_year smallint,
  ADD COLUMN IF NOT EXISTS birth_month smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'members_birth_year_range_check' AND conrelid = 'public.members'::regclass
  ) THEN
    ALTER TABLE public.members
      ADD CONSTRAINT members_birth_year_range_check
      CHECK (birth_year IS NULL OR (birth_year >= 1900 AND birth_year <= 2100));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'members_birth_month_range_check' AND conrelid = 'public.members'::regclass
  ) THEN
    ALTER TABLE public.members
      ADD CONSTRAINT members_birth_month_range_check
      CHECK (birth_month IS NULL OR (birth_month >= 1 AND birth_month <= 12));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'members_birth_month_requires_year_check' AND conrelid = 'public.members'::regclass
  ) THEN
    ALTER TABLE public.members
      ADD CONSTRAINT members_birth_month_requires_year_check
      CHECK (birth_month IS NULL OR birth_year IS NOT NULL);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.sync_member_birth_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.dob IS NOT NULL THEN
    NEW.birth_year := EXTRACT(YEAR FROM NEW.dob)::smallint;
    NEW.birth_month := EXTRACT(MONTH FROM NEW.dob)::smallint;
  ELSIF NEW.birth_month IS NOT NULL AND NEW.birth_year IS NULL THEN
    NEW.birth_month := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_member_birth_fields ON public.members;
CREATE TRIGGER trg_sync_member_birth_fields
  BEFORE INSERT OR UPDATE OF dob, birth_year, birth_month ON public.members
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_member_birth_fields();

-- Clear fabricated YYYY-01-01 dates on sheet-imported matrimonial members into birth_year (month unknown)
-- so members are prompted to complete their full Date of Birth during onboarding/profile update.
UPDATE public.members m
SET
  birth_year = EXTRACT(YEAR FROM m.dob)::smallint,
  birth_month = NULL,
  dob = NULL
WHERE m.dob IS NOT NULL
  AND to_char(m.dob, 'MM-DD') = '01-01'
  AND EXISTS (
    SELECT 1
    FROM public.matrimonial_profiles mp
    WHERE mp.member_id = m.id
      AND mp.external_profile_id IS NOT NULL
  );

-- Backfill birth_year and birth_month from genuine full DOBs across all remaining members.
UPDATE public.members
SET
  birth_year = EXTRACT(YEAR FROM dob)::smallint,
  birth_month = EXTRACT(MONTH FROM dob)::smallint
WHERE dob IS NOT NULL
  AND (
    birth_year IS DISTINCT FROM EXTRACT(YEAR FROM dob)::smallint
    OR birth_month IS DISTINCT FROM EXTRACT(MONTH FROM dob)::smallint
  );
