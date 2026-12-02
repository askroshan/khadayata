export interface MemberNameRow {
  first_name?: string | null;
  last_name?: string | null;
  chapter_id?: string | null;
}

const PLACEHOLDER_PARTS = new Set(["member", "pending", "verification"]);

/**
 * Returns true if a single name token is blank or a system placeholder.
 */
export function isPlaceholderNamePart(value?: string | null): boolean {
  const normalized = (value ?? "").trim().toLowerCase();
  return !normalized || PLACEHOLDER_PARTS.has(normalized);
}

/**
 * Sanitizes an invite name part so `"Member"`, `"Pending"`, and `"Verification"`
 * are never written to `public.members` or `auth.users.raw_user_meta_data`.
 */
export function sanitizeInviteNamePart(
  value?: string | null,
  _part?: "first" | "last",
): string {
  if (isPlaceholderNamePart(value)) return "";
  return value!.trim();
}

/**
 * Returns true when a member row holds only blank/placeholder name values.
 */
export function isStubMemberRow(
  member: Pick<MemberNameRow, "first_name" | "last_name"> | null | undefined,
): boolean {
  if (!member) return true;
  return isPlaceholderNamePart(member.first_name) && isPlaceholderNamePart(member.last_name);
}

/**
 * Builds `auth.users` invite metadata containing only real non-placeholder names.
 */
export function buildInviteAuthMetadata(
  firstName?: string | null,
  lastName?: string | null,
): Record<string, string> {
  const fn = sanitizeInviteNamePart(firstName);
  const ln = sanitizeInviteNamePart(lastName);
  const meta: Record<string, string> = {};
  if (fn) meta.first_name = fn;
  if (ln) meta.last_name = ln;
  return meta;
}

/**
 * Computes the `public.members` insert/update payload for invite flows without
 * overwriting existing real names or persisting placeholder strings.
 */
export function buildInviteMemberPatch(
  existing: MemberNameRow | null | undefined,
  incoming: {
    first_name?: string | null;
    last_name?: string | null;
    chapter_id?: string | null;
  },
  options?: { overwriteExisting?: boolean },
): {
  first_name: string;
  last_name: string;
  chapter_id: string | null;
} {
  const incomingFirst = sanitizeInviteNamePart(incoming.first_name);
  const incomingLast = sanitizeInviteNamePart(incoming.last_name);
  const existingFirst = sanitizeInviteNamePart(existing?.first_name);
  const existingLast = sanitizeInviteNamePart(existing?.last_name);
  const overwrite = options?.overwriteExisting ?? false;

  return {
    first_name: overwrite ? incomingFirst || existingFirst : existingFirst || incomingFirst,
    last_name: overwrite ? incomingLast || existingLast : existingLast || incomingLast,
    chapter_id: incoming.chapter_id || existing?.chapter_id || null,
  };
}

/**
 * Selects the greeting name strictly for outbound email copy without mutating DB state.
 */
export function pickInviteGreetingName(
  existing: Pick<MemberNameRow, "first_name" | "last_name"> | null | undefined,
  incomingFirstName?: string | null,
): string {
  return (
    sanitizeInviteNamePart(existing?.first_name) ||
    sanitizeInviteNamePart(incomingFirstName) ||
    "Member"
  );
}
