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

/**
 * Member and guardian ids stay in one PostgREST `or` filter.
 * The account email is returned separately because `or` splits unquoted values on `.`,
 * and an address like `name@example.com` makes the whole profile request fail.
 */
export function ownMatrimonialProfileFilters(
  memberIds: readonly string[],
  email: string | null | undefined,
): { memberOr: string; contactEmail: string | null } {
  const ids = [...new Set(memberIds.map((id) => id.trim()).filter((id) => id !== ""))];
  const memberOr = ids
    .flatMap((id) => [`member_id.eq.${id}`, `guardian_member_id.eq.${id}`])
    .join(",");
  const normalized = normalizeProfileEmail(email);
  return { memberOr, contactEmail: normalized === "" ? null : normalized };
}

function preferenceText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => preferenceText(item)).filter((item) => item !== "").join(", ");
  if (value == null) return "";
  return String(value).trim();
}

function firstPreference(...values: unknown[]): string {
  for (const value of values) {
    const text = preferenceText(value);
    if (text !== "") return text;
  }
  return "";
}

function preferenceRange(min: string, max: string, suffix: string): string {
  if (min !== "" && max !== "") return `${min} - ${max}${suffix}`;
  if (min !== "") return `${min}${suffix}`;
  if (max !== "") return `${max}${suffix}`;
  return "";
}

/** Imported sheets store age, education, and citizenship under more than one key. */
export function partnerPreferenceLines(
  preferences: Record<string, unknown> | null | undefined,
  summary?: string | null,
): { label: string; value: string }[] {
  const prefs = preferences ?? {};
  const ageMin = firstPreference(prefs.min_age, prefs.age_min);
  const ageMax = firstPreference(prefs.max_age, prefs.age_max);
  const age = firstPreference(prefs.age_range) || preferenceRange(ageMin, ageMax, "");
  const height = preferenceRange(firstPreference(prefs.min_height), firstPreference(prefs.max_height), " cm");
  const lines: { label: string; value: string }[] = [
    { label: "Age range", value: age },
    { label: "Height range", value: height },
    { label: "Diet", value: firstPreference(prefs.preferred_diet) },
    { label: "Marital status", value: firstPreference(prefs.preferred_marital_status) },
    { label: "Manglik", value: firstPreference(prefs.preferred_manglik) },
    { label: "Education", value: firstPreference(prefs.preferred_education, prefs.education) },
    { label: "Occupation", value: firstPreference(prefs.preferred_occupation) },
    { label: "Citizenship", value: firstPreference(prefs.preferred_citizenship, prefs.citizenship) },
    { label: "Other", value: firstPreference(prefs.other_aspects, summary) },
  ];
  return lines.filter((line) => line.value !== "");
}

/** Live removal is always archive first, then delete. */
export function archiveThenDeletePlan(profileId: string): ["archive", "delete"] {
  if (!profileId.trim()) {
    throw new Error("missing profile");
  }
  return ["archive", "delete"];
}
