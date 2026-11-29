#!/usr/bin/env node
/**
 * Resends corrected password-reset links (`/reset-password?token_hash=...&type=recovery`)
 * via production `send-reset-email` to community members who previously requested
 * a password reset.
 *
 * Required env vars:
 *   SUPABASE_URL
 *   SUPABASE_ANON_KEY
 *   CANDIDATES_FILE   Path to JSON array exported from auth.users + auth.audit_log_entries
 * Optional env vars:
 *   DRY_RUN=true|false (default: true)
 *   INCLUDE_SIGNED_IN=true|false (default: false)
 *   ONLY_EMAILS=a@b.com,c@d.com
 *   SITE_URL=https://khadayataonline.com
 */

import fs from "node:fs";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "";
const CANDIDATES_FILE = process.env.CANDIDATES_FILE || "";
const DRY_RUN = (process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const INCLUDE_SIGNED_IN = (process.env.INCLUDE_SIGNED_IN ?? "false").toLowerCase() === "true";
const SINCE_DATE = (process.env.SINCE_DATE || "").trim();
const SITE_URL = (process.env.SITE_URL || "https://khadayataonline.com").replace(/\/+$/, "");
const ONLY_EMAILS = (process.env.ONLY_EMAILS || "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const IGNORED_DOMAINS = [
  "@test.local",
  "@example.com",
  "@example.invalid",
  "@covauth.test",
];

const IGNORED_EMAILS = new Set([
  "global-admin@khadayataonline.com",
  "chapter-admin@khadayataonline.com",
  "data-steward@khadayataonline.com",
  "dir-manager@khadayataonline.com",
  "event-manager@khadayataonline.com",
  "finance-admin@khadayataonline.com",
  "publisher@khadayataonline.com",
  "moderator@khadayataonline.com",
  "member@khadayataonline.com",
  "unverified@khadayataonline.com",
]);

if (!SUPABASE_URL || !ANON_KEY || !CANDIDATES_FILE) {
  console.error("ERROR: SUPABASE_URL, SUPABASE_ANON_KEY, and CANDIDATES_FILE are required.");
  process.exit(1);
}

const raw = fs.readFileSync(CANDIDATES_FILE, "utf8").trim();
const allCandidates = raw ? JSON.parse(raw) : [];
if (!Array.isArray(allCandidates)) {
  console.error("ERROR: CANDIDATES_FILE did not contain a JSON array.");
  process.exit(1);
}

function isIgnoredTestEmail(email) {
  const lower = String(email || "").trim().toLowerCase();
  return IGNORED_EMAILS.has(lower) || IGNORED_DOMAINS.some((d) => lower.endsWith(d));
}

const sinceTs = SINCE_DATE ? Date.parse(SINCE_DATE) : NaN;
const realCandidates = allCandidates.filter((c) => c?.email && !isIgnoredTestEmail(c.email));

let selected = realCandidates.filter((c) => {
  if (ONLY_EMAILS.length > 0) {
    return ONLY_EMAILS.includes(String(c.email).trim().toLowerCase());
  }
  if (!INCLUDE_SIGNED_IN && !c.needs_reset) {
    return false;
  }
  if (Number.isFinite(sinceTs)) {
    const recTs = Date.parse(c.last_recovery_requested_at || "");
    if (!Number.isFinite(recTs) || recTs < sinceTs) return false;
  }
  return true;
});

// Deduplicate by normalized email just in case
const seen = new Set();
selected = selected.filter((c) => {
  const e = String(c.email).trim().toLowerCase();
  if (seen.has(e)) return false;
  seen.add(e);
  return true;
});

console.log("=== Password Reset Resend Audit ===");
console.log(JSON.stringify({
  dry_run: DRY_RUN,
  include_signed_in: INCLUDE_SIGNED_IN,
  only_emails: ONLY_EMAILS,
  total_recovery_records: allCandidates.length,
  non_test_records: realCandidates.length,
  selected_for_resend: selected.length,
}, null, 2));

console.log("\n--- All non-test users with recovery history ---");
for (const c of realCandidates) {
  const name = [c.first_name, c.last_name].filter(Boolean).join(" ") || "(no member row)";
  const loc = [c.city, c.country].filter(Boolean).join(", ");
  console.log(
    `  ${c.email} | ${name}${loc ? ` (${loc})` : ""} | recovery=${c.last_recovery_requested_at} | last_sign_in=${c.last_sign_in_at ?? "never"} | needs_reset=${c.needs_reset}`,
  );
}

if (DRY_RUN) {
  console.log(`\nDRY RUN complete. ${selected.length} user(s) would receive a corrected password reset link.`);
  process.exit(0);
}

if (selected.length === 0) {
  console.log("\nNo users selected to resend. Done.");
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sendReset(email) {
  const endpoint = `${SUPABASE_URL}/functions/v1/send-reset-email`;
  let lastStatus = 0;
  let lastBody = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Apikey: ANON_KEY,
      },
      body: JSON.stringify({
        email,
        type: "recovery",
        redirect_origin: SITE_URL,
      }),
    });
    lastStatus = res.status;
    lastBody = await res.text().catch(() => "");
    if (res.ok) {
      return { ok: true, status: lastStatus, body: lastBody };
    }
    if (attempt < 2 && [429, 502, 503, 504].includes(lastStatus)) {
      await sleep(1500);
      continue;
    }
    break;
  }
  return { ok: false, status: lastStatus, body: lastBody };
}

console.log(`\n--- Resending corrected password reset links to ${selected.length} user(s) ---`);
const sent = [];
const failed = [];

for (const c of selected) {
  const email = String(c.email).trim().toLowerCase();
  const result = await sendReset(email);
  if (result.ok) {
    console.log(`  [SENT]   ${email} (HTTP ${result.status})`);
    sent.push(email);
  } else {
    console.error(`  [FAILED] ${email} (HTTP ${result.status}): ${result.body}`);
    failed.push({ email, status: result.status, body: result.body });
  }
  await sleep(500);
}

console.log("\n=== Resend Summary ===");
console.log(JSON.stringify({ selected: selected.length, sent: sent.length, failed: failed.length, failed_details: failed }, null, 2));

if (failed.length > 0) {
  process.exit(1);
}
