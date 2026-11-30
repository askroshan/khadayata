/**
 * Single-source-of-truth helpers for member profile photos.
 * Canonical avatar lives on `members.photo_url`; `matrimonial_profiles.photos`
 * is used only as a fallback when `members.photo_url` is unset.
 */
function stripQueryAndHash(url: string): string {
  return url.split(/[?#]/)[0]?.trim() ?? "";
}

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

/**
 * Computes the updated `matrimonial_profiles.photos` array after replacing the
 * candidate's primary avatar photo, placing `newPrimaryUrl` at index 0 and
 * dropping the replaced primary/legacy duplicate while preserving extra photos.
 */
export function buildUpdatedMatrimonialPhotos(
  newPrimaryUrl: string,
  existingPhotos?: readonly (string | null | undefined)[] | null,
  previousPrimaryUrl?: string | null,
): string[] {
  const nextPrimary = newPrimaryUrl.trim();
  if (!nextPrimary) return [];

  const nextBase = stripQueryAndHash(nextPrimary);
  const prevPrimary = typeof previousPrimaryUrl === "string" ? previousPrimaryUrl.trim() : "";
  const prevBase = prevPrimary ? stripQueryAndHash(prevPrimary) : "";

  const extras: string[] = [];
  const seen = new Set<string>([nextPrimary]);

  if (Array.isArray(existingPhotos)) {
    existingPhotos.forEach((raw, idx) => {
      const candidate = typeof raw === "string" ? raw.trim() : "";
      if (!candidate) return;
      // Drop index 0 (replaced primary) and any stale duplicate of the new/previous primary URL
      if (idx === 0) return;
      const base = stripQueryAndHash(candidate);
      if (candidate === prevPrimary || (prevBase && base === prevBase) || (nextBase && base === nextBase)) {
        return;
      }
      if (!seen.has(candidate)) {
        seen.add(candidate);
        extras.push(candidate);
      }
    });
  }

  return [nextPrimary, ...extras];
}

/**
 * Removes a specific photo URL from `matrimonial_profiles.photos`.
 */
export function removeMatrimonialGalleryPhoto(
  photoUrlToRemove: string,
  existingPhotos?: readonly (string | null | undefined)[] | null,
): string[] {
  const target = photoUrlToRemove.trim();
  if (!Array.isArray(existingPhotos)) return [];
  return existingPhotos
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => Boolean(entry) && entry !== target);
}
