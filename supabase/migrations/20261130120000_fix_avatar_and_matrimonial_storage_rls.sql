-- Fix Storage RLS for `avatars` and `matrimonial-photos` buckets and align
-- `matrimonial_profiles.photos[1]` with canonical `members.photo_url`.
--
-- Root cause:
--   1. `20260419182519_fix_rls_security_issues.sql` dropped broad SELECT policies
--      on `storage.objects` for `avatars` and `matrimonial-photos` without
--      adding owner-scoped SELECT policies. Supabase Storage `upsert: true`
--      executes `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` and requires
--      owner-scoped SELECT + INSERT + UPDATE (with WITH CHECK).
--   2. Active `matrimonial_profiles.photos[1]` still pointed to legacy
--      `matrimonial-photos/.../profile.*` URLs even when `members.photo_url`
--      was updated to `/avatars/.../avatar.*`.

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('avatars', 'avatars', true, 5242880)
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = COALESCE(storage.buckets.file_size_limit, 5242880);

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('matrimonial-photos', 'matrimonial-photos', true, 10485760)
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = COALESCE(storage.buckets.file_size_limit, 10485760);

-- Avatars bucket: drop legacy/test policies and create clean owner-scoped policies
DROP POLICY IF EXISTS "Public can view avatars" ON storage.objects;
DROP POLICY IF EXISTS "Users can view own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can update own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete own avatar" ON storage.objects;
DROP POLICY IF EXISTS "covpo_avatars_insert" ON storage.objects;
DROP POLICY IF EXISTS "covpo_avatars_update" ON storage.objects;

CREATE POLICY "Users can view own avatar"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "Users can upload own avatar"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "Users can update own avatar"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "Users can delete own avatar"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

-- Matrimonial photos bucket: owner-scoped SELECT/INSERT/UPDATE/DELETE
DROP POLICY IF EXISTS "Public can view matrimonial photos" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated can view matrimonial photos" ON storage.objects;
DROP POLICY IF EXISTS "Users can view own matrimonial photos" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload own matrimonial photos" ON storage.objects;
DROP POLICY IF EXISTS "Users can update own matrimonial photos" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete own matrimonial photos" ON storage.objects;

CREATE POLICY "Users can view own matrimonial photos"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'matrimonial-photos' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "Users can upload own matrimonial photos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'matrimonial-photos' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "Users can update own matrimonial photos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'matrimonial-photos' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id = 'matrimonial-photos' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

CREATE POLICY "Users can delete own matrimonial photos"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'matrimonial-photos' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

-- Non-destructively align matrimonial_profiles.photos[1] with canonical members.photo_url
-- while preserving any extra gallery photos in photos[2:].
UPDATE public.matrimonial_profiles mp
SET photos = ARRAY[trim(m.photo_url)] || COALESCE(mp.photos[2:], ARRAY[]::text[]),
    updated_at = now()
FROM public.members m
WHERE mp.member_id = m.id
  AND mp.deleted_at IS NULL
  AND mp.is_deleted = false
  AND NULLIF(trim(coalesce(m.photo_url, '')), '') IS NOT NULL
  AND mp.photos[1] IS DISTINCT FROM trim(m.photo_url);
