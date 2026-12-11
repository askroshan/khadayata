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

export type MatrimonialManageMode = "existing" | "create" | "vouch";

/**
 * An imported or previously saved profile can be updated and deleted with no vouch.
 * A vouch (verification level 1 or higher) is required only to create a new profile.
 */
export function matrimonialManageMode(
  hasExistingProfile: boolean,
  verificationLevel: number | null | undefined,
): MatrimonialManageMode {
  if (hasExistingProfile) return "existing";
  if ((verificationLevel ?? 0) >= 1) return "create";
  return "vouch";
}

export interface OwnProfileCandidate {
  memberId: string;
  guardianMemberId?: string | null;
  contactEmail?: string | null;
  memberEmail?: string | null;
  memberUserId?: string | null;
}

export function isOwnMatrimonialProfile(
  profile: OwnProfileCandidate,
  owner: { memberId: string; email?: string | null; userId?: string | null },
): boolean {
  if (profile.memberId === owner.memberId) return true;
  if (profile.guardianMemberId && profile.guardianMemberId === owner.memberId) return true;
  return isProfileTiedToAccount(
    {
      contactEmail: profile.contactEmail,
      memberEmail: profile.memberEmail,
      memberUserId: profile.memberUserId,
    },
    { email: owner.email, userId: owner.userId },
  );
}

/** Live removal is always archive first, then delete. */
export function archiveThenDeletePlan(profileId: string): ["archive", "delete"] {
  if (!profileId.trim()) {
    throw new Error("missing profile");
  }
  return ["archive", "delete"];
}
