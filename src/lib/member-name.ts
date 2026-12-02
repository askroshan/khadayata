export interface MemberNameFields {
  first_name?: string | null;
  middle_names?: string | null;
  last_name?: string | null;
}

export interface FormatMemberNameOptions {
  includeMiddle?: boolean;
  email?: string | null;
  fallback?: string;
}

const DEFAULT_FALLBACK = "Pending Onboarding";

/**
 * Returns true when `firstName` is empty or a system placeholder
 * (`Member`, `Verification`, or `Pending` when not paired with a real surname).
 */
export function isPlaceholderFirstName(
  firstName?: string | null,
  lastName?: string | null,
): boolean {
  const fn = (firstName ?? "").trim().toLowerCase();
  if (!fn || fn === "member" || fn === "verification") return true;
  if (fn === "pending") {
    const ln = (lastName ?? "").trim().toLowerCase();
    return !ln || ln === "verification" || ln === "member";
  }
  return false;
}

/**
 * Returns true when `lastName` is empty or a system placeholder (`Member`, `Verification`).
 */
export function isPlaceholderLastName(lastName?: string | null): boolean {
  const ln = (lastName ?? "").trim().toLowerCase();
  return !ln || ln === "member" || ln === "verification";
}

/**
 * Strips placeholder strings from `public.members` name fields while preserving real names.
 */
export function cleanMemberNameParts(member: MemberNameFields | null | undefined): {
  firstName: string;
  middleNames: string;
  lastName: string;
} {
  if (!member) {
    return { firstName: "", middleNames: "", lastName: "" };
  }
  const rawFirst = (member.first_name ?? "").trim();
  const rawMiddle = (member.middle_names ?? "").trim();
  const rawLast = (member.last_name ?? "").trim();

  return {
    firstName: isPlaceholderFirstName(rawFirst, rawLast) ? "" : rawFirst,
    middleNames: rawMiddle,
    lastName: isPlaceholderLastName(rawLast) ? "" : rawLast,
  };
}

/**
 * Returns true when the member has at least one non-placeholder name part.
 */
export function hasRealMemberName(member: MemberNameFields | null | undefined): boolean {
  const { firstName, lastName } = cleanMemberNameParts(member);
  return Boolean(firstName || lastName);
}

/**
 * Formats a member's canonical display name from `public.members`.
 * Falls back to `options.email` (when supplied), then `options.fallback` / `"Pending Onboarding"`.
 */
export function formatMemberName(
  member: MemberNameFields | null | undefined,
  options?: FormatMemberNameOptions,
): string {
  const { firstName, middleNames, lastName } = cleanMemberNameParts(member);
  const parts = options?.includeMiddle
    ? [firstName, middleNames, lastName]
    : [firstName, lastName];
  const joined = parts.filter(Boolean).join(" ").trim();
  if (joined) return joined;

  const email = options?.email?.trim();
  if (email) return email;

  return options?.fallback ?? DEFAULT_FALLBACK;
}

/**
 * Computes uppercase avatar initials from canonical real name parts (or email/question mark).
 */
export function getMemberInitials(
  member: MemberNameFields | null | undefined,
  email?: string | null,
): string {
  const { firstName, lastName } = cleanMemberNameParts(member);
  const initials = `${firstName[0] ?? ""}${lastName[0] ?? ""}`.toUpperCase();
  if (initials) return initials;

  const emailChar = email?.trim()[0];
  return emailChar ? emailChar.toUpperCase() : "?";
}
