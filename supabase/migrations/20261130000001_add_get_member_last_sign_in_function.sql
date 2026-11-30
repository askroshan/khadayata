/*
  # Add function to fetch member last_sign_in_at timestamps for Global Admin

  1. New Function
    - `get_member_last_sign_in()` returns (member_id, last_sign_in_at)
    - SECURITY DEFINER with search_path = public, auth
    - Internal check: only returns rows if caller has Global Admin role
    - Filters to non-null last_sign_in_at ordered newest-first so even >1000
      members always return the most recently active users within PostgREST caps

  2. Security
    - REVOKE ALL from PUBLIC and REVOKE EXECUTE from anon
    - GRANT EXECUTE only to authenticated
*/

CREATE OR REPLACE FUNCTION public.get_member_last_sign_in()
RETURNS TABLE(member_id uuid, last_sign_in_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'Global Admin') THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT m.id AS member_id, u.last_sign_in_at
  FROM public.members m
  JOIN auth.users u ON u.id = m.user_id
  WHERE m.user_id IS NOT NULL
    AND u.last_sign_in_at IS NOT NULL
  ORDER BY u.last_sign_in_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_member_last_sign_in() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_member_last_sign_in() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_member_last_sign_in() TO authenticated;

COMMENT ON FUNCTION public.get_member_last_sign_in() IS
  'Returns member last_sign_in_at timestamps for Global Admin use in admin panel. Validates caller role internally.';
