-- Global Admin masquerade audit.
-- Browser roles cannot write. The masquerade edge function (service_role)
-- inserts a row on start and sets ended_at on switch-back or abandon.
-- No application DELETE.

CREATE TABLE IF NOT EXISTS public.masquerade_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL,
  target_user_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  end_reason text,
  CONSTRAINT masquerade_sessions_end_reason_check
    CHECK (end_reason IS NULL OR end_reason IN ('switch_back', 'abandon')),
  CONSTRAINT masquerade_sessions_distinct_users_check
    CHECK (admin_user_id <> target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_masquerade_sessions_admin_open
  ON public.masquerade_sessions (admin_user_id)
  WHERE ended_at IS NULL;

ALTER TABLE public.masquerade_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.masquerade_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.masquerade_sessions TO authenticated;
GRANT ALL ON public.masquerade_sessions TO service_role;

DROP POLICY IF EXISTS "Global Admin reads own masquerade sessions" ON public.masquerade_sessions;
CREATE POLICY "Global Admin reads own masquerade sessions"
  ON public.masquerade_sessions
  FOR SELECT
  TO authenticated
  USING (
    admin_user_id = (SELECT auth.uid())
    AND public.has_role((SELECT auth.uid()), 'Global Admin')
  );

DROP POLICY IF EXISTS "No direct insert on masquerade_sessions" ON public.masquerade_sessions;
CREATE POLICY "No direct insert on masquerade_sessions"
  ON public.masquerade_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS "No direct update on masquerade_sessions" ON public.masquerade_sessions;
CREATE POLICY "No direct update on masquerade_sessions"
  ON public.masquerade_sessions
  FOR UPDATE
  TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "No direct delete on masquerade_sessions" ON public.masquerade_sessions;
CREATE POLICY "No direct delete on masquerade_sessions"
  ON public.masquerade_sessions
  FOR DELETE
  TO authenticated
  USING (false);
