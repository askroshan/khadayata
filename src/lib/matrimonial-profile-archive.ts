export function normalizeProfileEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

export interface ProfileTieInput {
  contactEmail?: string | null;
  memberEmail?: string | null;
  memberUserId?: string | null;
}

export interface SessionTieInput {
  email?: string | null;
  userId?: string | null;
}

/**
 * A profile is tied to the signed-in account when the member user id matches,
 * or the member email matches, or the profile contact email matches.
 * A guardian login with a different email is not a tie.
 */
export function isProfileTiedToAccount(
  profile: ProfileTieInput | null | undefined,
  session: SessionTieInput,
): boolean {
  if (!profile) return false;
  const sessionUserId = session.userId ?? "";
  const memberUserId = profile.memberUserId ?? "";
  if (sessionUserId !== "" && memberUserId !== "" && sessionUserId === memberUserId) {
    return true;
  }
  const email = normalizeProfileEmail(session.email);
  if (email === "") return false;
  if (normalizeProfileEmail(profile.memberEmail) === email) return true;
  if (normalizeProfileEmail(profile.contactEmail) === email) return true;
  return false;
}

/** Live removal is always archive first, then delete. */
export function archiveThenDeletePlan(profileId: string): ["archive", "delete"] {
  if (!profileId.trim()) {
    throw new Error("missing profile");
  }
  return ["archive", "delete"];
}
