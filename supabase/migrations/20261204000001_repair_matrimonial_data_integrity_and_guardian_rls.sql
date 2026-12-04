-- Repair matrimonial data integrity issues identified by full Sheet vs Postgres QA audit,
-- and enable guardian_member_id RLS updates so parents/guardians can manage child profiles
-- without overwriting the child's public.members identity.
-- Strictly non-destructive (no row-deletion or truncation statements) and 100% idempotent.

-- 1. Guardian RLS support on public.matrimonial_profiles
DROP POLICY IF EXISTS "Members can update own and admins can update all matrimonial profiles" ON public.matrimonial_profiles;
CREATE POLICY "Members can update own and admins can update all matrimonial profiles"
  ON public.matrimonial_profiles
  FOR UPDATE
  TO authenticated
  USING (
    member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR guardian_member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR public.has_role((SELECT auth.uid()), 'Global Admin')
    OR public.has_role((SELECT auth.uid()), 'Data Steward')
  )
  WITH CHECK (
    member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR guardian_member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR public.has_role((SELECT auth.uid()), 'Global Admin')
    OR public.has_role((SELECT auth.uid()), 'Data Steward')
  );

-- 2. Cause A: Confirmed Google Form parent-entry fixes
-- 2a. India Row 95 (F-n -JIG-001): Mother Jigisha Shah entered own name instead of daughter Nidhi Shah
UPDATE public.members m
SET
  first_name = 'Nidhi',
  last_name = 'Shah',
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = '1ead4240-b300-4d3b-b094-aa570673fcab'::uuid
  AND m.id = mp.member_id
  AND lower(btrim(m.first_name)) = 'jigisha';

-- 2b. NRI Row 158 (M-/0-VIR-001): Father Rohit Shah entered own name instead of son Viraj Shah (Frankfurt, Germany)
UPDATE public.members m
SET
  first_name = 'Viraj',
  last_name = 'Shah',
  chapter_id = COALESCE((SELECT id FROM public.chapters WHERE name = 'Global' LIMIT 1), m.chapter_id),
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = 'ed09bbd1-993e-4576-b054-de8040df64bc'::uuid
  AND m.id = mp.member_id
  AND lower(btrim(m.first_name)) = 'rohit';

UPDATE public.matrimonial_profiles
SET
  country = 'Germany',
  citizenship = 'Germany',
  updated_at = now()
WHERE id = 'ed09bbd1-993e-4576-b054-de8040df64bc'::uuid
  AND (country = 'UK' OR citizenship = 'UK');

-- 2c. India Row 27 (M-00-DHR-002): Father entered own DOB 1958-06-30 instead of candidate Year Born 1994
UPDATE public.members m
SET
  dob = NULL,
  birth_year = 1994,
  birth_month = NULL,
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = '361c6a06-90c3-4a24-9940-b92d2ad74707'::uuid
  AND m.id = mp.member_id
  AND m.dob = DATE '1958-06-30';

-- 3. Cause B: Restore the 7 child member identities overwritten by email-based tmp_relink,
--    keeping the parent account as guardian_member_id so parent logins continue to work.
DO $$
DECLARE
  rec RECORD;
  v_parent_member_id uuid;
  v_parent_chapter_id uuid;
  v_child_photo text;
  v_new_uid uuid;
  v_child_member_id uuid;
  v_cc text;
  v_st text;
  v_ct text;
  v_raw_gid text;
  v_formatted_gid text;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('efe33445-a5d9-4d48-80af-c0583c9969f0'::uuid, 'vipul',         'Khevna',  'Shah',            'Female', NULL::date,        1999::smallint, '262',                     NULL::text,    'https://www.linkedin.com/in/khevna-shah-84271a122?utm_source=share&utm_campaign=share_via&utm_content=profile&utm_medium=android_app', false),
      ('eac49dbf-e081-4f15-ae41-fea7e0a8ea64'::uuid, 'tushar r shah', 'Maitree', 'Shah',            'Female', DATE '1994-04-21', 1994::smallint, 'Umreth',                  'Gandhinagar', NULL::text,    false),
      ('0b765a5b-6a90-4f21-bcc8-ce2b8fbf6db0'::uuid, 'tejas',         'Jeel',    'Shah (Vaishnav)', 'Male',   NULL::date,        1999::smallint, '21 Gam Dasha Khadayata',  NULL::text,    'https://www.linkedin.com/in/jeel-vaishnav/?lipi=urn%3Ali%3Apage%3Ad_flagship3_profile_view_base_contact_details%3BT%2FocbJHSSIS5FqAYL4lSKA%3D%3D', false),
      ('b3f212a8-54e8-41e5-8661-a0c56f425a8c'::uuid, 'ketu',          'Parth',   'Parikh',          'Male',   NULL::date,        1993::smallint, 'Umereth visha khadayata', NULL::text,    NULL::text,    false),
      ('0dad546c-1b50-429d-a69e-e0ff12aa27e4'::uuid, 'dr nayana',     'Rajvi',   'Gandhi',          'Female', DATE '1997-08-11', 1997::smallint, 'Umreth',                  'Bhavnagar',   NULL::text,    false),
      ('69711516-e1f4-4c65-ba1f-902cad52a51e'::uuid, 'shah',          'Meet',    'Shah',            'Male',   DATE '1998-07-26', 1998::smallint, 'Umreth',                  'Rajpipla',    'https://www.linkedin.com/in/meet-shah-860b88193', false),
      ('5a5d8f1f-c9a8-4e30-ba7b-cbc1e599bc1d'::uuid, 'girish',        'Nirmit',  'Shah',            'Male',   DATE '1995-05-15', 1995::smallint, 'Modasa Dasha Khadayta',   'Ahmedabad',   NULL::text,    true)
    ) AS t(profile_id, parent_first_lower, child_first, child_last, child_gender, child_dob, child_birth_year, child_ekda, child_birth_place, child_linkedin, clear_parent_dob)
  LOOP
    SELECT
      mp.member_id,
      m.chapter_id,
      COALESCE(NULLIF(btrim(mp.photos[1]), ''), NULLIF(btrim(m.photo_url), ''))
    INTO v_parent_member_id, v_parent_chapter_id, v_child_photo
    FROM public.matrimonial_profiles mp
    JOIN public.members m ON m.id = mp.member_id
    WHERE mp.id = rec.profile_id
      AND lower(btrim(m.first_name)) = rec.parent_first_lower;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_new_uid := gen_random_uuid();
    INSERT INTO auth.users (
      id,
      instance_id,
      aud,
      role,
      email,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at
    ) VALUES (
      v_new_uid,
      '00000000-0000-0000-0000-000000000000'::uuid,
      'authenticated',
      'authenticated',
      NULL,
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('first_name', rec.child_first, 'last_name', rec.child_last),
      now(),
      now()
    );

    SELECT
      CASE WHEN length(co.iso2) = 2 THEN upper(co.iso2) ELSE 'IN' END,
      CASE WHEN length(s.code) >= 2 THEN upper(substring(s.code FROM 1 FOR 2)) ELSE 'GL' END,
      CASE WHEN length(ct.code) = 3 THEN upper(ct.code) ELSE 'GLO' END
    INTO v_cc, v_st, v_ct
    FROM public.chapters ch
    LEFT JOIN public.countries co ON co.id = ch.country_id
    LEFT JOIN public.states s ON s.id = ch.state_id
    LEFT JOIN public.cities ct ON ct.id = ch.city_id
    WHERE ch.id = v_parent_chapter_id;

    v_cc := COALESCE(v_cc, 'IN');
    v_st := COALESCE(v_st, 'GL');
    v_ct := COALESCE(v_ct, 'GLO');

    v_raw_gid := public.generate_global_id(v_cc, v_st, v_ct);
    v_formatted_gid := 'KHD-'
      || substring(v_raw_gid FROM 4 FOR 7) || '-'
      || substring(v_raw_gid FROM 11 FOR 2) || '-'
      || substring(v_raw_gid FROM 13 FOR 6) || '-'
      || substring(v_raw_gid FROM 19 FOR 1);

    UPDATE public.members
    SET
      first_name = rec.child_first,
      last_name = rec.child_last,
      gender = rec.child_gender,
      dob = rec.child_dob,
      birth_year = rec.child_birth_year,
      birth_month = CASE WHEN rec.child_dob IS NOT NULL THEN EXTRACT(MONTH FROM rec.child_dob)::smallint ELSE NULL END,
      chapter_id = v_parent_chapter_id,
      global_id = v_formatted_gid,
      photo_url = v_child_photo,
      ekda = rec.child_ekda,
      birth_place = rec.child_birth_place,
      social_links = CASE WHEN rec.child_linkedin IS NOT NULL THEN jsonb_build_object('linkedin', rec.child_linkedin) ELSE '{}'::jsonb END,
      onboarding_completed = true,
      updated_at = now()
    WHERE user_id = v_new_uid
    RETURNING id INTO v_child_member_id;

    IF v_child_member_id IS NULL THEN
      INSERT INTO public.members (
        user_id, first_name, last_name, gender, dob, birth_year, birth_month,
        chapter_id, global_id, photo_url, ekda, birth_place, social_links, onboarding_completed
      ) VALUES (
        v_new_uid, rec.child_first, rec.child_last, rec.child_gender, rec.child_dob,
        rec.child_birth_year,
        CASE WHEN rec.child_dob IS NOT NULL THEN EXTRACT(MONTH FROM rec.child_dob)::smallint ELSE NULL END,
        v_parent_chapter_id, v_formatted_gid, v_child_photo, rec.child_ekda, rec.child_birth_place,
        CASE WHEN rec.child_linkedin IS NOT NULL THEN jsonb_build_object('linkedin', rec.child_linkedin) ELSE '{}'::jsonb END,
        true
      )
      RETURNING id INTO v_child_member_id;
    END IF;

    UPDATE public.matrimonial_profiles
    SET
      member_id = v_child_member_id,
      guardian_member_id = v_parent_member_id,
      updated_at = now()
    WHERE id = rec.profile_id;

    UPDATE public.members
    SET
      photo_url = CASE WHEN photo_url = v_child_photo THEN NULL ELSE photo_url END,
      dob = CASE WHEN rec.clear_parent_dob AND dob = DATE '1995-05-15' THEN NULL ELSE dob END,
      birth_year = CASE WHEN rec.clear_parent_dob AND dob = DATE '1995-05-15' THEN NULL ELSE birth_year END,
      birth_month = CASE WHEN rec.clear_parent_dob AND dob = DATE '1995-05-15' THEN NULL ELSE birth_month END,
      updated_at = now()
    WHERE id = v_parent_member_id;
  END LOOP;
END $$;

-- 3b. Self-account corruptions from relink (Nisha Nisha + 2026 DOB, Saloni Saloni)
UPDATE public.members m
SET
  first_name = 'Nisha',
  last_name = 'Maheshbhai',
  dob = DATE '1988-09-06',
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = 'c1fea6a6-295e-442f-b242-ab95267b956e'::uuid
  AND m.id = mp.member_id
  AND (lower(btrim(m.last_name)) = 'nisha' OR m.dob = DATE '2026-09-06');

UPDATE public.members m
SET
  last_name = 'Shah',
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = 'b548cfc5-a5aa-4a85-80a8-d70ec129fb6a'::uuid
  AND m.id = mp.member_id
  AND lower(btrim(m.last_name)) = 'saloni';

-- 4. Cause C: Import / backfill / schema fixes
-- 4a. Fix 7 India 10x/100x decimal heights + 3 floor-rounded heights/weights
UPDATE public.matrimonial_profiles SET height_cm = 158, updated_at = now() WHERE id = 'd51574fa-7776-4919-a8ea-b331e105bf5d'::uuid AND height_cm = 15849;
UPDATE public.matrimonial_profiles SET height_cm = 165, updated_at = now() WHERE id = '58e7b3a0-d6f7-4027-9aef-f42d9b9adf5c'::uuid AND height_cm = 1651;
UPDATE public.matrimonial_profiles SET height_cm = 150, updated_at = now() WHERE id = 'ed578b00-5d6e-4815-80dc-0d0a6c826969'::uuid AND height_cm = 14986;
UPDATE public.matrimonial_profiles SET height_cm = 160, updated_at = now() WHERE id = 'e3e67cd0-24ef-417a-accc-06145e4f0402'::uuid AND height_cm = 16002;
UPDATE public.matrimonial_profiles SET height_cm = 157, updated_at = now() WHERE id = '1a7189e7-5cf1-43b7-80cc-34ab4087a1bd'::uuid AND height_cm = 15748;
UPDATE public.matrimonial_profiles SET height_cm = 173, updated_at = now() WHERE id = '0db785d7-2540-421e-8490-62d99bc5c66d'::uuid AND height_cm = 1725;
UPDATE public.matrimonial_profiles SET height_cm = 175, updated_at = now() WHERE id = '4d154503-ba6a-4006-bc4e-8357d940f3b7'::uuid AND height_cm = 17526;
UPDATE public.matrimonial_profiles SET height_cm = 178, updated_at = now() WHERE id = 'f376c0f8-73da-4ad7-8e59-eed11251dbe5'::uuid AND height_cm = 177;
UPDATE public.matrimonial_profiles SET height_cm = 173, updated_at = now() WHERE id = '0fb5bfc9-9f8c-4108-bcda-330a5b3727d4'::uuid AND height_cm = 172;
UPDATE public.matrimonial_profiles SET weight_kg = 62, updated_at = now() WHERE id = 'f3e37431-cca2-4e8a-a4cc-531caad9de81'::uuid AND weight_kg = 61;

-- 4b. Fix M-00-DHR-001 cross-region collision on Dhruv Talati (0256248c-9397-4ded-8058-3bcef48b7dcc)
UPDATE public.members m
SET
  first_name = 'Dhruv',
  last_name = 'Talati',
  ekda = 'Umreth',
  social_links = COALESCE(m.social_links, '{}'::jsonb) - 'linkedin',
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = '0256248c-9397-4ded-8058-3bcef48b7dcc'::uuid
  AND m.id = mp.member_id
  AND lower(btrim(m.first_name)) = 'dhruvin'
  AND lower(btrim(m.last_name)) = 'parikh';

UPDATE public.matrimonial_profiles
SET
  linkedin_url = NULL,
  updated_at = now()
WHERE id = '0256248c-9397-4ded-8058-3bcef48b7dcc'::uuid
  AND linkedin_url LIKE '%dhruvin-parikh%';

-- 4c. Clear leftover Nov-1 coverage-seed fake fields on 4 real active NRI profiles
UPDATE public.matrimonial_profiles
SET
  current_state = NULL,
  father_name = NULL,
  mother_name = NULL,
  gotra = NULL,
  manglik = NULL,
  native_place = NULL,
  complexion = NULL,
  education_field = NULL,
  updated_at = now()
WHERE id = '0e0e5a6b-0716-47eb-b202-5359fd2d65f1'::uuid
  AND father_name = 'Seed Father';

UPDATE public.matrimonial_profiles
SET
  current_state = CASE WHEN current_state = 'Maharashtra' THEN NULL ELSE current_state END,
  father_name = CASE WHEN father_name = 'F' THEN NULL ELSE father_name END,
  mother_name = CASE WHEN mother_name = 'M' THEN NULL ELSE mother_name END,
  gotra = CASE WHEN gotra = 'Bharadwaj' THEN NULL ELSE gotra END,
  manglik = CASE WHEN manglik = 'No' THEN NULL ELSE manglik END,
  sisters_count = CASE WHEN id = 'df1c2ea1-4d66-4759-b49a-2d288dc8a0e0'::uuid AND sisters_count IS NULL THEN 0 ELSE sisters_count END,
  updated_at = now()
WHERE id IN (
  'df1c2ea1-4d66-4759-b49a-2d288dc8a0e0'::uuid,
  '28785ef7-0104-42cd-a589-63d4f8bc648f'::uuid,
  '4b90ecc3-da0b-40ee-bee9-4f1affb6b601'::uuid
)
  AND (father_name = 'F' OR mother_name = 'M' OR current_state = 'Maharashtra');

-- 4d. Clear leaked 'Gujarat' current_state on 4 cross-sheet NRI profiles
UPDATE public.matrimonial_profiles
SET
  current_state = NULL,
  updated_at = now()
WHERE id IN (
  '4c7109f7-b7fd-4840-abd7-7e81e4e6073b'::uuid,
  '3f04bfd8-0fbe-4c5e-8ce9-dbc1b178a32a'::uuid,
  '54dcb4b7-0913-4288-a991-d17028a57b7f'::uuid,
  'd4a07028-716d-4893-8f8b-f3c3f0afcade'::uuid
)
  AND current_state = 'Gujarat';

-- 4e. Normalize Gujarati state 'અન્ય' -> 'Other' on Bhumi Shah
UPDATE public.matrimonial_profiles
SET
  current_state = 'Other',
  updated_at = now()
WHERE id = '1a7189e7-5cf1-43b7-80cc-34ab4087a1bd'::uuid
  AND current_state = 'અન્ય';

-- 4f. Restore dual citizenships
UPDATE public.matrimonial_profiles
SET citizenship = 'USA, Canada', updated_at = now()
WHERE id = '0fb5bfc9-9f8c-4108-bcda-330a5b3727d4'::uuid
  AND citizenship = 'Canada';

UPDATE public.matrimonial_profiles
SET citizenship = 'Canada, India', updated_at = now()
WHERE id = '43be2c4d-19a8-4ae3-aabe-2ce06c263d0a'::uuid
  AND citizenship = 'Canada';

-- 4g. Fix Kunj Shah email typo (radiffmail -> rediffmail)
UPDATE public.matrimonial_profiles
SET contact_email = 'maheshnshah@rediffmail.com', updated_at = now()
WHERE id = 'a5bb2324-5dc8-461a-bccb-4c3395b3cfed'::uuid
  AND contact_email = 'maheshnshah@radiffmail.com';

-- 4h. Fix Yesha Shah (Sydney, Nova Scotia, Canada) chapter_id without altering immutable global_id
UPDATE public.members m
SET
  chapter_id = (SELECT id FROM public.chapters WHERE name = 'Halifax-Nova-Scotia Canada Chapter' LIMIT 1),
  updated_at = now()
FROM public.matrimonial_profiles mp
WHERE mp.id = '2ea418bc-7fad-493f-a777-cc98f253feeb'::uuid
  AND m.id = mp.member_id
  AND EXISTS (SELECT 1 FROM public.chapters WHERE name = 'Halifax-Nova-Scotia Canada Chapter');

-- 4i. Restore wiped imported preferences keys on Ketul Shah & Jay Shah without losing their web edits
UPDATE public.matrimonial_profiles
SET
  preferences = jsonb_build_object(
    'gender', 'Female',
    'age_range', 'Upto 2 years older or 4 years younger than Candidate',
    'citizenship', jsonb_build_array('Foreign Citizen', 'Foreign Green Card or PR', 'Foreign Work Permit', 'Foreign Student Visa'),
    'education', jsonb_build_array('PhD', 'Masters', 'Bachelors'),
    'other_aspects', 'Honest, Well cultured, Goal oriented'
  ) || COALESCE(preferences, '{}'::jsonb),
  updated_at = now()
WHERE id = '92c4381f-db07-411f-bb8c-60418a77e4cc'::uuid
  AND NOT (preferences ? 'gender');

UPDATE public.matrimonial_profiles
SET
  preferences = jsonb_build_object(
    'gender', 'Female',
    'age_range', 'Upto 4 years older than Candidate, Upto 4 years older or 2 years younger than Candidate',
    'citizenship', jsonb_build_array('Foreign Citizen', 'Foreign Green Card or PR', 'Foreign Work Permit', 'Foreign Student Visa', 'India'),
    'education', jsonb_build_array('PhD', 'Masters'),
    'other_aspects', 'Respect family value, understanding each other, kind, honest, joyful.'
  ) || COALESCE(preferences, '{}'::jsonb),
  updated_at = now()
WHERE id = 'ff421c59-57f3-465c-a90d-d729b7eb0fcd'::uuid
  AND NOT (preferences ? 'gender');

-- 4j. Soft-archive duplicate person Rajkumar Shah (M96, keeping M95 Raj Shah active)
UPDATE public.matrimonial_profiles
SET
  is_deleted = true,
  deleted_at = COALESCE(deleted_at, now()),
  updated_at = now()
WHERE id = '2cdb3fff-f0ab-48f2-a0e7-45caa66e8c96'::uuid
  AND is_deleted = false;
