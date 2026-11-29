/**
 * Rewrites legacy GoTrue `/auth/v1/verify` links that were sent without the
 * self-hosted `/supabase` reverse-proxy prefix (e.g.
 * `https://khadayataonline.com/auth/v1/verify?...`) to the configured
 * `VITE_SUPABASE_URL` endpoint (`https://khadayataonline.com/supabase/auth/v1/verify?...`).
 *
 * Returns `null` if forwarding would loop back to the exact same origin + pathname.
 */
export function buildSupabaseVerifyRedirectUrl(
  currentHref: string,
  supabaseUrl: string | undefined,
): string | null {
  if (!supabaseUrl?.trim()) return null;

  try {
    const current = new URL(currentHref);
    const base = new URL(supabaseUrl.trim().replace(/\/+$/, ""));
    const basePath = base.pathname.replace(/\/+$/, "");
    const targetPath = `${basePath}/auth/v1/verify`;

    if (base.origin === current.origin && targetPath === current.pathname) {
      return null;
    }

    const params = new URLSearchParams(current.search);
    if (params.get("type") === "recovery") {
      params.set("redirect_to", `${current.origin}/reset-password`);
    }

    const target = new URL(`${base.origin}${targetPath}`);
    target.search = params.toString();
    return target.toString();
  } catch {
    return null;
  }
}
