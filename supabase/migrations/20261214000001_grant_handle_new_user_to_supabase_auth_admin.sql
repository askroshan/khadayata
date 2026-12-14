-- Restore EXECUTE on public.handle_new_user() to supabase_auth_admin (GoTrue's DB role).
-- Migrations 20261202000001 and 20261210000001 ran REVOKE ALL ... FROM PUBLIC without
-- re-granting EXECUTE to supabase_auth_admin, causing every new signup since Dec 2, 2026
-- to fail with "permission denied for function handle_new_user".
-- anon and authenticated remain revoked.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT EXECUTE ON FUNCTION public.handle_new_user() TO supabase_auth_admin;
  END IF;
END $$;
