#!/usr/bin/env node
/**
 * Repairs NRI matrimonial profile photos that were imported from the scrambled
 * `The IMGUR URL` column instead of the canonical `Photo URL` column.
 *
 * Safety invariants:
 * - Strict keyed per-row mapping; missing/non-direct/duplicate `Photo URL`
 *   rows are skipped cleanly without falling back to `The IMGUR URL` or
 *   shifting row alignment.
 * - Image MIME + magic-byte validation on every fetched `Photo URL`.
 * - Protects candidate-uploaded photos via SHA-256 + timestamp comparison.
 * - Non-destructive updates only: uses Storage `x-upsert: true`
 *   followed by SHA-256 verification and `members.photo_url` /
 *   `matrimonial_profiles.photos` PATCH updates.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import {
  parseCsv,
  isDirectImageUrl,
  hasValidImageMagicBytes,
  extensionForMimeType,
  buildKeyedPhotoRepairCandidates,
  buildDbLookupIndex,
  matchSheetRowToDbRecord,
  decidePhotoRepairAction,
  buildPublicAvatarUrl,
  buildUpdatedPhotosArray,
} from "./lib/nri-photo-repair-utils.mjs";

const DEFAULT_NRI_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1-HTS2huAepzQsSlzM0gfPRTx1N8xDJV4W7Uv-Kzs2M4/export?format=csv";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const DB_SNAPSHOT_FILE = process.env.DB_SNAPSHOT_FILE || "";
const DRY_RUN = (process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const ONLY_MEMBER_IDS = new Set(
  (process.env.ONLY_MEMBER_IDS || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean),
);
const SHEET_CSV_FILE = process.env.SHEET_CSV_FILE || "";
const SHEET_URL = process.env.NRI_SHEET_CSV_URL || DEFAULT_NRI_SHEET_URL;
const IMPORT_CUTOFF_ISO = process.env.IMPORT_CUTOFF_ISO || "2026-11-26T00:00:00Z";
const FETCH_DELAY_MS = Number(process.env.FETCH_DELAY_MS || "400");

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url, opts = {}, maxAttempts = 3) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: {
          "User-Agent": USER_AGENT,
          ...(opts.headers || {}),
        },
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
        if (attempt < maxAttempts) {
          await sleep(1000 * 2 ** (attempt - 1));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
    }
  }
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

async function fetchValidatedImage(url) {
  const res = await fetchWithRetry(url);
  if (!res.ok) {
    return { ok: false, reason: `http_${res.status}` };
  }
  const contentType = res.headers.get("content-type") || "";
  const ext = extensionForMimeType(contentType);
  if (!ext) {
    return { ok: false, reason: `invalid_content_type:${contentType}` };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!hasValidImageMagicBytes(bytes, contentType)) {
    return { ok: false, reason: "invalid_image_magic_bytes" };
  }
  const mimeType = contentType.split(";")[0].trim().toLowerCase();
  return {
    ok: true,
    bytes,
    mimeType,
    ext,
    hash: sha256Hex(bytes),
  };
}

async function fetchCurrentAvatarBytes(dbRecord) {
  const candidateUrls = [];
  if (dbRecord.photo_url) {
    candidateUrls.push(dbRecord.photo_url);
  }
  if (dbRecord.avatar_object_name && SUPABASE_URL) {
    candidateUrls.push(
      `${SUPABASE_URL}/storage/v1/object/public/avatars/${dbRecord.avatar_object_name}`,
    );
  }

  for (const url of candidateUrls) {
    try {
      const headers = url.startsWith(SUPABASE_URL)
        ? { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` }
        : {};
      const res = await fetchWithRetry(url, { headers }, 2);
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > 0) {
          return { ok: true, url, hash: sha256Hex(bytes), size: bytes.length };
        }
      }
    } catch {
      // Try next URL candidate
    }
  }

  // Fallback to authenticated storage object endpoint if public proxy URL was unreachable
  if (dbRecord.avatar_object_name && SUPABASE_URL && SERVICE_ROLE_KEY) {
    try {
      const authUrl = `${SUPABASE_URL}/storage/v1/object/authenticated/avatars/${dbRecord.avatar_object_name}`;
      const res = await fetchWithRetry(
        authUrl,
        { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` } },
        2,
      );
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > 0) {
          return { ok: true, url: authUrl, hash: sha256Hex(bytes), size: bytes.length };
        }
      }
    } catch {
      // Ignore
    }
  }

  return { ok: false, hash: null, size: 0 };
}

async function uploadAndVerifyAvatar({ userId, bytes, mimeType, ext, expectedHash, existingPhotoUrl }) {
  const objectPath = `${userId}/avatar.${ext}`;
  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/avatars/${objectPath}`;
  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": mimeType,
      "x-upsert": "true",
    },
    body: bytes,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Storage upload failed (${uploadRes.status}): ${errText}`);
  }

  const cacheBuster = Math.floor(Date.now() / 1000);
  const newPhotoUrl = buildPublicAvatarUrl({
    existingPhotoUrl,
    supabaseUrl: SUPABASE_URL,
    userId,
    ext,
    cacheBuster,
  });

  // Verify uploaded bytes round-trip via authenticated storage read (and public URL if accessible)
  const verifyUrl = `${SUPABASE_URL}/storage/v1/object/authenticated/avatars/${objectPath}`;
  const verifyRes = await fetch(verifyUrl, {
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    },
  });
  if (!verifyRes.ok) {
    throw new Error(`Post-upload storage verification failed (${verifyRes.status})`);
  }
  const verifiedBytes = new Uint8Array(await verifyRes.arrayBuffer());
  const verifiedHash = sha256Hex(verifiedBytes);
  if (verifiedHash !== expectedHash) {
    throw new Error(`Post-upload SHA-256 mismatch: expected ${expectedHash}, got ${verifiedHash}`);
  }

  return newPhotoUrl;
}

async function patchRestRow(table, id, payload) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`PATCH ${table}(${id}) failed (${res.status}): ${errText}`);
  }
}

async function main() {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !DB_SNAPSHOT_FILE) {
    console.error("ERROR: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and DB_SNAPSHOT_FILE are required.");
    process.exit(1);
  }

  const dbRows = JSON.parse(fs.readFileSync(DB_SNAPSHOT_FILE, "utf8"));
  if (!Array.isArray(dbRows)) {
    throw new Error(`Expected array in DB_SNAPSHOT_FILE: ${DB_SNAPSHOT_FILE}`);
  }

  let csvText;
  if (SHEET_CSV_FILE) {
    csvText = fs.readFileSync(SHEET_CSV_FILE, "utf8");
  } else {
    const sheetRes = await fetchWithRetry(SHEET_URL);
    if (!sheetRes.ok) {
      throw new Error(`Failed to fetch NRI Google Sheet CSV (HTTP ${sheetRes.status})`);
    }
    csvText = await sheetRes.text();
  }

  const sheetRows = parseCsv(csvText);
  const { candidates: allCandidates, skipped: preSkipped } = buildKeyedPhotoRepairCandidates(sheetRows);
  const candidates =
    ONLY_MEMBER_IDS.size > 0
      ? allCandidates.filter((c) => ONLY_MEMBER_IDS.has(c.externalId))
      : allCandidates;

  const dbIndex = buildDbLookupIndex(dbRows);

  const summary = {
    dryRun: DRY_RUN,
    sheetRows: sheetRows.length,
    preSkippedCount: preSkipped.length,
    preSkippedReasons: preSkipped.reduce((acc, s) => {
      acc[s.reason] = (acc[s.reason] || 0) + 1;
      return acc;
    }, {}),
    candidatesEvaluated: candidates.length,
    plannedRepairs: 0,
    repaired: 0,
    alreadyCorrect: 0,
    skippedProtected: 0,
    skippedInvalidImage: 0,
    unmatchedOrAmbiguous: 0,
    failed: 0,
  };

  for (const s of preSkipped) {
    if (s.reason !== "already_matches_alt_column") {
      console.log(`[SKIP] Row ${s.rowNumber} | ${s.externalId} | ${s.firstName} ${s.lastName} -> ${s.reason}`);
    }
  }

  for (const cand of candidates) {
    try {
      const match = matchSheetRowToDbRecord(cand, dbIndex);
      if (!match.record) {
        summary.unmatchedOrAmbiguous++;
        console.log(
          `[UNMATCHED] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName} -> ${match.reason}`,
        );
        continue;
      }

      const db = match.record;
      if (!db.user_id || !db.member_id) {
        summary.unmatchedOrAmbiguous++;
        console.log(
          `[UNMATCHED] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName} -> missing_user_or_member_id`,
        );
        continue;
      }

      await sleep(FETCH_DELAY_MS);
      const correctImg = await fetchValidatedImage(cand.photoUrl);
      if (!correctImg.ok) {
        summary.skippedInvalidImage++;
        console.log(
          `[SKIP] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName} -> invalid_image_response (${correctImg.reason})`,
        );
        continue;
      }

      let wrongHash = null;
      if (isDirectImageUrl(cand.wrongImgurUrl)) {
        await sleep(FETCH_DELAY_MS);
        const wrongImg = await fetchValidatedImage(cand.wrongImgurUrl);
        if (wrongImg.ok) {
          wrongHash = wrongImg.hash;
        }
      }

      const currentAvatar = await fetchCurrentAvatarBytes(db);
      const decision = decidePhotoRepairAction({
        currentHash: currentAvatar.hash,
        correctHash: correctImg.hash,
        wrongHash,
        storageUpdatedAt: db.avatar_updated_at || null,
        importCutoffIso: IMPORT_CUTOFF_ISO,
      });

      if (!decision.shouldRepair) {
        if (decision.reason === "already_correct") {
          summary.alreadyCorrect++;
        } else {
          summary.skippedProtected++;
        }
        console.log(
          `[KEEP] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName} (matchedBy=${match.matchedBy}) -> ${decision.reason}`,
        );
        continue;
      }

      summary.plannedRepairs++;
      if (DRY_RUN) {
        console.log(
          `[WOULD_REPAIR] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName} | member=${db.member_id} | matchedBy=${match.matchedBy} | reason=${decision.reason} | ext=${correctImg.ext} | bytes=${correctImg.bytes.length}`,
        );
        continue;
      }

      const newPhotoUrl = await uploadAndVerifyAvatar({
        userId: db.user_id,
        bytes: correctImg.bytes,
        mimeType: correctImg.mimeType,
        ext: correctImg.ext,
        expectedHash: correctImg.hash,
        existingPhotoUrl: db.photo_url,
      });

      await patchRestRow("members", db.member_id, { photo_url: newPhotoUrl });

      if (db.profile_id) {
        const nextPhotos = buildUpdatedPhotosArray({
          newPhotoUrl,
          previousPhotoUrl: db.photo_url,
          existingPhotos: db.photos,
        });
        await patchRestRow("matrimonial_profiles", db.profile_id, { photos: nextPhotos });
      }

      summary.repaired++;
      console.log(
        `[REPAIRED] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName} | member=${db.member_id} | reason=${decision.reason} | newUrl=${newPhotoUrl}`,
      );
    } catch (err) {
      summary.failed++;
      console.error(
        `[FAILED] Row ${cand.rowNumber} | ${cand.externalId} | ${cand.firstName} ${cand.lastName}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  console.log("\n=== NRI PHOTO REPAIR SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));

  if (summary.failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
