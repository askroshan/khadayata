export const DUPLICATE_SIGNUP_MESSAGE =
  "An account with this email already exists. Sign in instead.";

export function normalizeSignupEmail(email: string): string {
  return email.trim().toLowerCase();
}

type SignupIdentity = { id?: string };
type SignupUser = { identities?: SignupIdentity[] | null } | null;
type SignupError = { message?: string } | null;

/**
 * GoTrue rejects some duplicate signups with "already registered", and
 * accepts others with an empty identities array and no error. Both are
 * an existing account, not a new one.
 */
export function isDuplicateSignup(result: { error: SignupError; user: SignupUser }): boolean {
  const message = result.error?.message ?? "";
  if (/already registered|already been registered|already exists/i.test(message)) {
    return true;
  }
  if (result.error) return false;
  const identities = result.user?.identities;
  if (Array.isArray(identities) && identities.length === 0) return true;
  return false;
}
