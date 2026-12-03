/**
 * Pure, deterministic helpers for repairing NRI matrimonial profile photos
 * from the canonical `Photo URL` column without positional shifting or
 * falling back to the scrambled `The IMGUR URL` column.
 */

const DIRECT_IMAGE_PATH_RE = /\.(jpe?g|png|webp|gif)$/i;

/**
 * Parse CSV text into keyed row objects with 1-based sheet row numbers (`_row`).
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r, idx) => {
    const obj = { _row: idx + 2 };
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = (r[i] ?? "").trim();
    }
    return obj;
  });
}

/**
 * Normalize an email string and fix common domain typos.
 */
export function fixEmailTypo(raw) {
  const e = (raw || "").trim().toLowerCase();
  if (!e || !e.includes("@")) return "";
  return e
    .replace(/@gmil\.com$/, "@gmail.com")
    .replace(/@gmai\.com$/, "@gmail.com")
    .replace(/@gmal\.com$/, "@gmail.com")
    .replace(/@gmail\.con$/, "@gmail.com")
    .replace(/@gmial\.com$/, "@gmail.com")
    .replace(/@yaho\.com$/, "@yahoo.com");
}

/**
 * Return true if the country represents India (or is unset/blank).
 */
export function isIndiaCountry(country) {
  const c = (country || "").trim().toLowerCase();
  return !c || c === "india" || c === "in" || c === "ind" || c === "bharat";
}

/**
 * Validate that a URL points directly to an image resource rather than an HTML album/gallery page.
 */
export function isDirectImageUrl(rawUrl) {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) return false;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "imgur.com" || hostname === "www.imgur.com") {
    return false;
  }
  return DIRECT_IMAGE_PATH_RE.test(parsed.pathname);
}

/**
 * Verify image MIME type and leading magic bytes to reject HTML error/album pages.
 */
export function hasValidImageMagicBytes(bytes, contentType) {
  const mime = (contentType || "").split(";")[0].trim().toLowerCase();
  if (!mime.startsWith("image/")) return false;
  if (!bytes || bytes.length < 4) return false;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // GIF: GIF87a or GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return true;
  }
  return false;
}

/**
 * Map an image Content-Type to a canonical file extension.
 */
export function extensionForMimeType(contentType) {
  const mime = (contentType || "").split(";")[0].trim().toLowerCase();
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return null;
}

function collectRowEmails(row) {
  const emails = [];
  for (const raw of [row["Email Address"], row["Candidate or Parent Email"]]) {
    const first = fixEmailTypo((raw || "").split(/[;,]/)[0]);
    if (first && !emails.includes(first)) emails.push(first);
  }
  return emails;
}

/**
 * Build strictly keyed repair candidates from NRI sheet rows.
 * Any row with missing, non-direct, or duplicate `Photo URL` is skipped cleanly
 * without falling back to `The IMGUR URL` or shifting subsequent rows.
 */
export function buildKeyedPhotoRepairCandidates(sheetRows) {
  const photoUrlCounts = new Map();
  for (const row of sheetRows) {
    const photoUrl = (row["Photo URL"] || "").trim();
    if (photoUrl && isDirectImageUrl(photoUrl)) {
      photoUrlCounts.set(photoUrl, (photoUrlCounts.get(photoUrl) || 0) + 1);
    }
  }

  const candidates = [];
  const skipped = [];

  for (let i = 0; i < sheetRows.length; i++) {
    const row = sheetRows[i];
    const rowNumber = row._row ?? i + 2;
    const externalId = (row["Member-ID"] || row["Member ID"] || "").trim().toUpperCase();
    const firstName = (row["First Name"] || "").trim();
    const lastName = (row["Last Name"] || "").trim();
    const photoUrl = (row["Photo URL"] || "").trim();
    const wrongImgurUrl = (row["The IMGUR URL"] || "").trim();

    if (!photoUrl) {
      skipped.push({ rowNumber, externalId, firstName, lastName, reason: "missing_photo_url" });
      continue;
    }

    if (!isDirectImageUrl(photoUrl)) {
      skipped.push({ rowNumber, externalId, firstName, lastName, photoUrl, reason: "non_direct_photo_url" });
      continue;
    }

    if ((photoUrlCounts.get(photoUrl) || 0) > 1) {
      skipped.push({ rowNumber, externalId, firstName, lastName, photoUrl, reason: "duplicate_photo_url" });
      continue;
    }

    if (photoUrl === wrongImgurUrl) {
      skipped.push({ rowNumber, externalId, firstName, lastName, photoUrl, reason: "already_matches_alt_column" });
      continue;
    }

    candidates.push({
      rowNumber,
      externalId,
      emails: collectRowEmails(row),
      firstName,
      lastName,
      yearBorn: (row["Year Born"] || "").trim(),
      city: (row["Present City"] || "").trim(),
      gender: (row["Gender"] || "").trim(),
      photoUrl,
      wrongImgurUrl,
    });
  }

  return { candidates, skipped };
}

/**
 * Build lookup indices over active DB rows for deterministic matching.
 */
export function buildDbLookupIndex(dbRows) {
  const byEmail = new Map();
  const byExtId = new Map();
  const byName = new Map();

  const addEmail = (raw, row) => {
    const cleaned = fixEmailTypo((raw || "").split(/[;,]/)[0]);
    if (!cleaned) return;
    if (!byEmail.has(cleaned)) byEmail.set(cleaned, []);
    const list = byEmail.get(cleaned);
    if (!list.includes(row)) list.push(row);
  };

  for (const r of dbRows) {
    addEmail(r.auth_email, r);
    addEmail(r.contact_email, r);

    const extId = (r.external_profile_id || "").trim().toUpperCase();
    if (extId) {
      if (!byExtId.has(extId)) byExtId.set(extId, []);
      byExtId.get(extId).push(r);
    }

    const nk = `${(r.first_name || "").trim().toLowerCase()}|${(r.last_name || "").trim().toLowerCase()}`;
    if (!byName.has(nk)) byName.set(nk, []);
    byName.get(nk).push(r);
  }

  return { byEmail, byExtId, byName };
}

function disambiguateNriCandidates(pool, candidate) {
  const nriOnly = pool.filter((r) => !isIndiaCountry(r.country));
  let filtered = nriOnly.length > 0 ? nriOnly : pool;

  if (filtered.length > 1 && candidate.gender) {
    const g = candidate.gender.trim().toLowerCase();
    const gFiltered = filtered.filter((r) => (r.gender || "").trim().toLowerCase() === g);
    if (gFiltered.length > 0) filtered = gFiltered;
  }

  if (filtered.length > 1 && candidate.yearBorn) {
    const yFiltered = filtered.filter(
      (r) =>
        (r.birth_year && String(r.birth_year) === candidate.yearBorn) ||
        (r.dob && String(r.dob).startsWith(candidate.yearBorn)),
    );
    if (yFiltered.length > 0) filtered = yFiltered;
  }

  if (filtered.length > 1 && candidate.city) {
    const c = candidate.city.trim().toLowerCase();
    const cFiltered = filtered.filter((r) => (r.current_city || "").trim().toLowerCase() === c);
    if (cFiltered.length > 0) filtered = cFiltered;
  }

  return filtered.length === 1 ? filtered[0] : null;
}

/**
 * Match a keyed NRI sheet candidate to an active NRI DB record.
 */
export function matchSheetRowToDbRecord(candidate, index) {
  const emailCandidates = [];
  for (const email of candidate.emails || []) {
    const hits = index.byEmail.get(email) || [];
    for (const hit of hits) {
      if (!emailCandidates.includes(hit)) emailCandidates.push(hit);
    }
  }
  if (emailCandidates.length > 0) {
    const nriEmailHits = emailCandidates.filter((r) => !isIndiaCountry(r.country));
    const resolved = disambiguateNriCandidates(nriEmailHits.length > 0 ? nriEmailHits : emailCandidates, candidate);
    if (resolved) return { record: resolved, matchedBy: "email" };
  }

  if (candidate.externalId) {
    const extHits = (index.byExtId.get(candidate.externalId.toUpperCase()) || []).filter(
      (r) => !isIndiaCountry(r.country),
    );
    if (extHits.length === 1) return { record: extHits[0], matchedBy: "external_profile_id" };
  }

  const nk = `${(candidate.firstName || "").trim().toLowerCase()}|${(candidate.lastName || "").trim().toLowerCase()}`;
  const nameHits = (index.byName.get(nk) || []).filter((r) => !isIndiaCountry(r.country));
  if (nameHits.length === 1) return { record: nameHits[0], matchedBy: "unique_nri_name" };

  return { record: null, matchedBy: null, reason: "ambiguous_or_unmatched" };
}

/**
 * Decide whether to overwrite a member's avatar without clobbering photos uploaded by the member.
 */
export function decidePhotoRepairAction({
  currentHash,
  correctHash,
  wrongHash,
  storageUpdatedAt,
  importCutoffIso = "2026-11-26T00:00:00Z",
}) {
  if (currentHash && correctHash && currentHash === correctHash) {
    return { shouldRepair: false, reason: "already_correct" };
  }
  if (currentHash && wrongHash && currentHash === wrongHash) {
    return { shouldRepair: true, reason: "confirmed_wrong_imgur_hash" };
  }
  if (storageUpdatedAt) {
    const updatedMs = Date.parse(storageUpdatedAt);
    const cutoffMs = Date.parse(importCutoffIso);
    if (!Number.isNaN(updatedMs) && !Number.isNaN(cutoffMs) && updatedMs < cutoffMs) {
      return { shouldRepair: true, reason: "untouched_nov25_import" };
    }
  }
  return { shouldRepair: false, reason: "skip_candidate_uploaded_newer_photo" };
}

/**
 * Derive the public storage URL preserving any existing proxy prefix (e.g., `/supabase/storage/v1/object/public`).
 */
export function buildPublicAvatarUrl({ existingPhotoUrl, supabaseUrl, userId, ext, cacheBuster }) {
  const objectPath = `avatars/${userId}/avatar.${ext}`;
  const existing = typeof existingPhotoUrl === "string" ? existingPhotoUrl.trim() : "";
  const marker = "/storage/v1/object/public/";
  const idx = existing.indexOf(marker);
  const basePrefix =
    idx !== -1
      ? `${existing.slice(0, idx)}${marker}`
      : `${(supabaseUrl || "").replace(/\/$/, "")}${marker}`;
  const suffix = cacheBuster ? `?t=${cacheBuster}` : "";
  return `${basePrefix}${objectPath}${suffix}`;
}

function stripQueryAndHash(url) {
  return url.split(/[?#]/)[0]?.trim() ?? "";
}

/**
 * Compute updated `matrimonial_profiles.photos` placing `newPhotoUrl` at index 0
 * and removing replaced primary duplicates while preserving genuine extra gallery photos.
 */
export function buildUpdatedPhotosArray({ newPhotoUrl, previousPhotoUrl, existingPhotos }) {
  const nextPrimary = (newPhotoUrl || "").trim();
  if (!nextPrimary) return [];

  const nextBase = stripQueryAndHash(nextPrimary);
  const prevPrimary = typeof previousPhotoUrl === "string" ? previousPhotoUrl.trim() : "";
  const prevBase = prevPrimary ? stripQueryAndHash(prevPrimary) : "";

  const extras = [];
  const seen = new Set([nextPrimary]);

  if (Array.isArray(existingPhotos)) {
    existingPhotos.forEach((raw, idx) => {
      const candidate = typeof raw === "string" ? raw.trim() : "";
      if (!candidate) return;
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
