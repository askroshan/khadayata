-- Grant Global Admin to the existing live account roshan@cogdina.com.
-- Does not create an auth user or a member row. Fails if that account has no member.

DO $$
DECLARE
  v_member_id uuid;
  v_role_id uuid;
  v_matches integer;
BEGIN
  SELECT count(*) INTO v_matches
  FROM public.members m
  JOIN auth.users au ON au.id = m.user_id
  WHERE lower(btrim(au.email)) = 'roshan@cogdina.com';

  IF v_matches <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one member for roshan@cogdina.com, found %', v_matches;
  END IF;

  SELECT m.id INTO v_member_id
  FROM public.members m
  JOIN auth.users au ON au.id = m.user_id
  WHERE lower(btrim(au.email)) = 'roshan@cogdina.com';

  SELECT r.id INTO v_role_id
  FROM public.roles r
  WHERE r.name = 'Global Admin' AND r.scope = 'global'
  ORDER BY r.id
  LIMIT 1;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Global Admin role is missing';
  END IF;

  INSERT INTO public.role_assignments (role_id, member_id, start_date, end_date)
  SELECT v_role_id, v_member_id, CURRENT_DATE, NULL
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.role_assignments ra
    WHERE ra.member_id = v_member_id
      AND ra.role_id = v_role_id
      AND (ra.end_date IS NULL OR ra.end_date >= CURRENT_DATE)
  );
END $$;
