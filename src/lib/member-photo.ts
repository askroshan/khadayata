/**
 * Single-source-of-truth helpers for member profile photos.
 * Canonical avatar lives on `members.photo_url`; `matrimonial_profiles.photos`
 * is used only as a fallback when `members.photo_url` is unset.
 */
export function resolveMemberPhotoUrl(
  memberPhotoUrl?: string | null,
  fallbackPhotos?: readonly (string | null | undefined)[] | null,
): string | null {
  const canonical = typeof memberPhotoUrl === "string" ? memberPhotoUrl.trim() : "";
  if (canonical) return canonical;

  if (Array.isArray(fallbackPhotos)) {
    for (const entry of fallbackPhotos) {
      const candidate = typeof entry === "string" ? entry.trim() : "";
      if (candidate) return candidate;
    }
  }

  return null;
}

/**
 * Builds a deduplicated gallery array with canonical `member.photo_url` first,
 * followed by any additional entries from `matrimonial_profiles.photos`.
 */
export function collectMatrimonialGalleryPhotos(
  memberPhotoUrl?: string | null,
  profilePhotos?: readonly (string | null | undefined)[] | null,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushUnique = (raw?: string | null) => {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  pushUnique(memberPhotoUrl);
  if (Array.isArray(profilePhotos)) {
    for (const entry of profilePhotos) {
      pushUnique(entry);
    }
  }

  return result;
}
