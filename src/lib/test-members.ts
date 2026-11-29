/**
 * Local E2E / QA seed members (see docs/test-data.md).
 *
 * Seeded with first_name = "E2E" and *@khadayataonline.com emails so role
 * accounts can sign in for tests. They must stay in the DB for E2E/login,
 * but should not appear on public or member-facing rosters/directories.
 */
export const E2E_MEMBER_FIRST_NAME = "E2E";

export function isE2ETestMember(member: {
  first_name?: string | null;
}): boolean {
  return (member.first_name ?? "").trim().toUpperCase() === E2E_MEMBER_FIRST_NAME;
}

const PLACEHOLDER_FIRST_NAMES = new Set(["member", "pending", "verification"]);
const PLACEHOLDER_LAST_NAMES = new Set(["member", "verification"]);

/**
 * Returns true when a member row holds a stub/placeholder name (e.g. "Member Member",
 * "Pending Verification", or blank) so public rosters and homepage cards never leak it.
 */
export function isPlaceholderMemberName(
  member: {
    first_name?: string | null;
    last_name?: string | null;
  } | null | undefined,
): boolean {
  if (!member) return true;
  const fn = (member.first_name ?? "").trim().toLowerCase();
  const ln = (member.last_name ?? "").trim().toLowerCase();
  if (!fn || PLACEHOLDER_FIRST_NAMES.has(fn)) return true;
  if (PLACEHOLDER_LAST_NAMES.has(ln) && (!fn || PLACEHOLDER_FIRST_NAMES.has(fn))) {
    return true;
  }
  return false;
}
