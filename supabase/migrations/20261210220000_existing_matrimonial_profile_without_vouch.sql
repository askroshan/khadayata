-- A new matrimonial profile requires L1 (two vouches).
-- An existing profile, including a sheet import, can be updated by its owner
-- even when that owner is still unverified. Ownership is the member row,
-- the guardian row, the profile contact email, or the member email.

DROP POLICY IF EXISTS "Members and admins can create matrimonial profiles" ON public.matrimonial_profiles;
CREATE POLICY "Members and admins can create matrimonial profiles"
  ON public.matrimonial_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    member_id IN (
      SELECT members.id
      FROM public.members
      WHERE members.user_id = (SELECT auth.uid())
        AND members.verification_level >= 1
    )
    OR public.has_role((SELECT auth.uid()), 'Global Admin')
    OR public.has_role((SELECT auth.uid()), 'Data Steward')
  );

DROP POLICY IF EXISTS "Members can update own and admins can update all matrimonial profiles" ON public.matrimonial_profiles;
CREATE POLICY "Members can update own and admins can update all matrimonial profiles"
  ON public.matrimonial_profiles
  FOR UPDATE
  TO authenticated
  USING (
    member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR guardian_member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR (
      lower(btrim(coalesce(contact_email, ''))) <> ''
      AND lower(btrim(contact_email)) = lower(btrim(coalesce((SELECT auth.jwt() ->> 'email'), '')))
    )
    OR member_id IN (
      SELECT members.id
      FROM public.members
      WHERE lower(btrim(coalesce(members.email, ''))) <> ''
        AND lower(btrim(members.email)) = lower(btrim(coalesce((SELECT auth.jwt() ->> 'email'), '')))
    )
    OR public.has_role((SELECT auth.uid()), 'Global Admin')
    OR public.has_role((SELECT auth.uid()), 'Data Steward')
  )
  WITH CHECK (
    member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR guardian_member_id IN (SELECT members.id FROM public.members WHERE members.user_id = (SELECT auth.uid()))
    OR (
      lower(btrim(coalesce(contact_email, ''))) <> ''
      AND lower(btrim(contact_email)) = lower(btrim(coalesce((SELECT auth.jwt() ->> 'email'), '')))
    )
    OR member_id IN (
      SELECT members.id
      FROM public.members
      WHERE lower(btrim(coalesce(members.email, ''))) <> ''
        AND lower(btrim(members.email)) = lower(btrim(coalesce((SELECT auth.jwt() ->> 'email'), '')))
    )
    OR public.has_role((SELECT auth.uid()), 'Global Admin')
    OR public.has_role((SELECT auth.uid()), 'Data Steward')
  );
