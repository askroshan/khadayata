/**
 * Deno-free helpers for building safe password-reset and email-verification URLs.
 * Imported by both `send-reset-email/index.ts` (Deno) and Vitest unit tests.
 */

export const DEFAULT_SITE_ORIGIN = "https://khadayataonline.com";

const ALLOWED_PROD_ORIGINS = new Set([
  "https://khadayataonline.com",
  "https://www.khadayataonline.com",
]);

/**
 * Validates a candidate origin against the trusted production and localhost allowlist.
 * Falls back to `https://khadayataonline.com` to prevent open-redirect or phishing links.
 */
export function resolveSafeSiteOrigin(candidate?: string | null): string {
  if (!candidate || typeof candidate !== "string") {
    return DEFAULT_SITE_ORIGIN;
  }
  try {
    const parsed = new URL(candidate.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return DEFAULT_SITE_ORIGIN;
    }
    const origin = parsed.origin;
    if (ALLOWED_PROD_ORIGINS.has(origin)) {
      return origin;
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return origin;
    }
    return DEFAULT_SITE_ORIGIN;
  } catch {
    return DEFAULT_SITE_ORIGIN;
  }
}

export type GenerateLinkErrorKind = "user_not_found" | "already_confirmed" | "error";

/**
 * Maps GoTrue `generateLink` error messages to an outcome. Unknown users are
 * reported as success to callers (no account enumeration); an already-confirmed
 * signup needs no verification email.
 */
export function classifyGenerateLinkError(
  message: string | undefined | null,
  linkType: "recovery" | "signup",
): GenerateLinkErrorKind {
  const msg = (message ?? "").toLowerCase();
  if (msg.includes("not found") || msg.includes("no user")) return "user_not_found";
  if (linkType === "signup" && msg.includes("already been registered")) return "already_confirmed";
  return "error";
}

export interface GenerateLinkProperties {
  action_link?: string;
  hashed_token?: string;
}

/**
 * Builds the user-facing link sent in password-reset / signup emails.
 *
 * We prefer direct SPA URLs carrying `token_hash` over GoTrue's `action_link`
 * so that:
 * 1. Reverse-proxy path prefixes (`/supabase/auth/v1/verify`) and internal
 *    `API_EXTERNAL_URL` values never cause SPA 404s or broken hosts.
 * 2. For `recovery`, email link scanners prefetching the link do not consume
 *    the one-time token before the user submits their new password.
 */
export function buildResetActionUrl(
  properties: GenerateLinkProperties,
  linkType: "recovery" | "signup",
  siteOrigin: string,
): string {
  const safeOrigin = resolveSafeSiteOrigin(siteOrigin);
  const hashedToken = properties.hashed_token?.trim();

  if (linkType === "recovery" && hashedToken) {
    return `${safeOrigin}/reset-password?token_hash=${encodeURIComponent(hashedToken)}&type=recovery`;
  }

  if (linkType === "signup" && hashedToken) {
    return `${safeOrigin}/auth/v1/verify?token_hash=${encodeURIComponent(hashedToken)}&type=signup`;
  }

  return properties.action_link ?? `${safeOrigin}/reset-password`;
}
