#!/usr/bin/env node
/**
 * Audits both canonical Matrimonial Google Sheets (NRI + India) against
 * production `matrimonial_profiles` + `members` + `auth.users`, generates
 * safe idempotent SQL to:
 *   1. Backfill real `Email Address` (fixing Gmail typos) onto `auth.users`
 *      rows where `email IS NULL` (previously synthetic @khadayataonline.local).
 *   2. Backfill any missing fields on `matrimonial_profiles` and `members`
 *      (contact_email, father/mother name & occupation, current_state,
 *      birth_country, first_language, languages_spoken, smoking/drinking/health,
 *      brothers/sisters, employment_type, whatsapp_number, contact_number,
 *      ekda, partner_preferences_summary, preferences, linkedin_url, dob,
 *      social_links.linkedin).
 *
 * Outputs SQL to SQL_OUT_FILE and an audit report to stdout.
 */

import fs from "node:fs";

const SHEETS = [
  { name: "NRI", id: "1-HTS2huAepzQsSlzM0gfPRTx1N8xDJV4W7Uv-Kzs2M4" },
  { name: "India", id: "1YuBOgHPMkvshhYKgYFEMm5ghh7uGLB7UAGE08mm9bk0" },
];

const DB_SNAPSHOT_FILE = process.env.DB_SNAPSHOT_FILE || "/tmp/matrimonial_db_snapshot.json";
const SQL_OUT_FILE = process.env.SQL_OUT_FILE || "/tmp/matrimonial_backfill.sql";

function parseCsv(text) {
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
  return rows.slice(1).map((r) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = (r[i] ?? "").trim();
    }
    return obj;
  });
}

function fixEmailTypo(raw) {
  const e = (raw || "").trim().toLowerCase();
  if (!e || !e.includes("@")) return "";
  return e
    .replace(/@gmil\.com$/, "@gmail.com")
    .replace(/@gmai\.com$/, "@gmail.com")
    .replace(/@gmail\.con$/, "@gmail.com")
    .replace(/@gmial\.com$/, "@gmail.com")
    .replace(/@yaho\.com$/, "@yahoo.com");
}

function sqlStr(val) {
  if (val === null || val === undefined || val === "") return "NULL";
  return `'${String(val).replace(/'/g, "''")}'`;
}

const MONTH_MAP = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function parseMonthNumber(rawMonth) {
  const s = (rawMonth || "").trim().toLowerCase();
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 12 ? n : null;
  }
  return MONTH_MAP[s] ?? null;
}

function parseSheetBirth(rawDob, monthBorn, yearBorn) {
  if (rawDob) {
    // Handle MM/DD/YYYY or YYYY-MM-DD full date of birth only
    const m = rawDob.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) {
      const mm = Number(m[1]), dd = Number(m[2]), yyyy = Number(m[3]);
      if (yyyy >= 1900 && yyyy <= 2100 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return {
          dob: `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`,
          birthYear: yyyy,
          birthMonth: mm,
        };
      }
    }
    const iso = rawDob.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) {
      const yyyy = Number(iso[1]), mm = Number(iso[2]), dd = Number(iso[3]);
      if (yyyy >= 1900 && yyyy <= 2100 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return { dob: rawDob.trim(), birthYear: yyyy, birthMonth: mm };
      }
    }
  }
  const yMatch = (yearBorn || "").trim().match(/^(\d{4})$/);
  if (!yMatch) return { dob: null, birthYear: null, birthMonth: null };
  const yyyy = Number(yMatch[1]);
  if (yyyy < 1900 || yyyy > 2100) return { dob: null, birthYear: null, birthMonth: null };
  return {
    dob: null,
    birthYear: yyyy,
    birthMonth: parseMonthNumber(monthBorn),
  };
}

function normalizeState(raw) {
  const s = (raw || "").trim();
  if (!s) return "";
  if (s === "ગુજરાત") return "Gujarat";
  if (s === "મહારાષ્ટ્ર") return "Maharashtra";
  if (s === "અન્ય") return "Other";
  return s;
}

function normalizeCitizenships(raw) {
  const parts = (raw || "")
    .split(/[,;/&]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out.join(", ");
}

function parseRoundedInt(raw, min, max) {
  const num = Number((raw || "").trim());
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  return rounded >= min && rounded <= max ? rounded : null;
}

function isPlaceholderName(firstName, lastName) {
  const fn = (firstName || "").trim().toLowerCase();
  const ln = (lastName || "").trim().toLowerCase();
  if (!fn || fn === "member" || fn === "pending" || fn === "verification") return true;
  if (ln === "member" || ln === "verification") return true;
  return false;
}

function isIndiaCountry(country) {
  const c = (country || "").trim().toLowerCase();
  return !c || c === "india" || c === "in";
}

async function main() {
  const dbRows = JSON.parse(fs.readFileSync(DB_SNAPSHOT_FILE, "utf8"));

  // Print DB fill-rate audit
  const fieldsToAudit = [
    "external_profile_id",
    "auth_email",
    "contact_email",
    "father_name",
    "father_occupation",
    "mother_name",
    "mother_occupation",
    "current_state",
    "birth_country",
    "first_language",
    "smoking_habits",
    "drinking_habits",
    "health_disclosure",
    "employment_type",
    "whatsapp_number",
    "contact_number",
    "ekda",
    "linkedin_url",
    "partner_preferences_summary",
    "dob",
  ];
  console.log(`=== PRODUCTION DB AUDIT (${dbRows.length} active matrimonial profiles) ===`);
  for (const f of fieldsToAudit) {
    const filled = dbRows.filter((r) => r[f] !== null && r[f] !== undefined && String(r[f]).trim() !== "").length;
    console.log(`  ${f.padEnd(28)}: ${filled}/${dbRows.length}`);
  }

  // Index DB rows by external_profile_id, normalized email(s), and normalized first+last name
  const byExtId = new Map();
  const byEmail = new Map();
  const byName = new Map();
  const usedAuthEmails = new Set();
  const addEmailIdx = (rawEmail, row) => {
    const cleaned = fixEmailTypo((rawEmail || "").split(/[;,]/)[0]);
    if (!cleaned) return;
    if (!byEmail.has(cleaned)) byEmail.set(cleaned, []);
    const list = byEmail.get(cleaned);
    if (!list.includes(row)) list.push(row);
  };
  for (const r of dbRows) {
    if (r.external_profile_id) byExtId.set(r.external_profile_id.trim().toUpperCase(), r);
    addEmailIdx(r.auth_email, r);
    addEmailIdx(r.contact_email, r);
    const nk = `${(r.first_name || "").trim().toLowerCase()}|${(r.last_name || "").trim().toLowerCase()}`;
    if (!byName.has(nk)) byName.set(nk, []);
    byName.get(nk).push(r);
    if (r.auth_email) usedAuthEmails.add(r.auth_email.trim().toLowerCase());
  }

  // Fetch both Google Sheets
  const sheetRows = [];
  for (const s of SHEETS) {
    const url = `https://docs.google.com/spreadsheets/d/${s.id}/export?format=csv`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok) throw new Error(`Failed to fetch ${s.name} sheet: HTTP ${res.status}`);
    const parsed = parseCsv(await res.text());
    for (const r of parsed) sheetRows.push({ _sheet: s.name, ...r });
  }
  console.log(`\nFetched ${sheetRows.length} total rows from both Google Sheets.`);

  const sqlLines = ["BEGIN;"];
  let matched = 0;
  let unmatched = 0;
  const unmatchedSample = [];
  let emailsBackfilled = 0;
  let emailConflicts = 0;
  let profilesBackfilled = 0;
  let namesRepaired = 0;
  let onboardingRestored = 0;
  let memberFieldsRestored = 0;
  let dobBackfilled = 0;
  let linkedinBackfilled = 0;

  const disambiguateByAttrs = (candidates, sheetRow) => {
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    const sheetIsIndia = sheetRow._sheet === "India";
    const sGender = (sheetRow["Gender"] || "").trim().toLowerCase();
    const sYear = (sheetRow["Year Born"] || "").trim();
    const sCity = (sheetRow["Present City"] || "").trim().toLowerCase();
    let pool = candidates;
    const regionFiltered = pool.filter((c) => isIndiaCountry(c.country) === sheetIsIndia);
    if (regionFiltered.length > 0) pool = regionFiltered;
    if (pool.length > 1 && sGender) {
      const gFiltered = pool.filter((c) => (c.gender || "").trim().toLowerCase() === sGender);
      if (gFiltered.length > 0) pool = gFiltered;
    }
    if (pool.length > 1 && sYear) {
      const yFiltered = pool.filter(
        (c) => (c.birth_year && String(c.birth_year) === sYear) || (c.dob && String(c.dob).startsWith(sYear)),
      );
      if (yFiltered.length > 0) pool = yFiltered;
    }
    if (pool.length > 1 && sCity) {
      const cFiltered = pool.filter((c) => (c.current_city || "").trim().toLowerCase() === sCity);
      if (cFiltered.length > 0) pool = cFiltered;
    }
    return pool.length === 1 ? pool[0] : null;
  };

  for (const r of sheetRows) {
    const sheetIsIndia = r._sheet === "India";
    const extId = (r["Member-ID"] || r["Member ID"] || "").trim().toUpperCase();
    const fn = (r["First Name"] || "").trim();
    const ln = (r["Last Name"] || "").trim();
    const nk = `${fn.toLowerCase()}|${ln.toLowerCase()}`;

    // 1. Prefer email match first (with region/gender/year/city disambiguation)
    const emailCandidates = [];
    for (const rawCandidateEmail of [r["Email Address"], r["Candidate or Parent Email"]]) {
      const cleaned = fixEmailTypo((rawCandidateEmail || "").split(/[;,]/)[0]);
      if (cleaned && byEmail.has(cleaned)) {
        for (const c of byEmail.get(cleaned)) {
          if (!emailCandidates.includes(c)) emailCandidates.push(c);
        }
      }
    }
    let db = disambiguateByAttrs(emailCandidates, r);

    // 2. Fallback to external_profile_id scoped to matching India vs NRI region
    if (!db && extId) {
      const extHit = byExtId.get(extId);
      if (extHit && isIndiaCountry(extHit.country) === sheetIsIndia) {
        db = extHit;
      }
    }

    // 3. Fallback to unique name match within matching region
    if (!db) {
      const nameMatches = (byName.get(nk) || []).filter((c) => isIndiaCountry(c.country) === sheetIsIndia);
      if (nameMatches.length === 1) db = nameMatches[0];
    }
    if (!db) {
      unmatched++;
      if (unmatchedSample.length < 10) {
        unmatchedSample.push({ sheet: r._sheet, extId, name: `${fn} ${ln}`.trim() });
      }
      continue;
    }
    matched++;

    // 1. Backfill real auth.users.email if currently NULL
    const realEmail = fixEmailTypo(r["Email Address"] || r["Candidate or Parent Email"]);
    if (realEmail && !db.auth_email && db.user_id) {
      if (!usedAuthEmails.has(realEmail)) {
        usedAuthEmails.add(realEmail);
        db.auth_email = realEmail;
        emailsBackfilled++;
        sqlLines.push(
          `UPDATE auth.users SET email = ${sqlStr(realEmail)}, updated_at = now() WHERE id = ${sqlStr(db.user_id)} AND email IS NULL AND NOT EXISTS (SELECT 1 FROM auth.users u2 WHERE lower(u2.email) = ${sqlStr(realEmail)});`,
        );
      } else {
        emailConflicts++;
      }
    }

    // 2. Backfill missing matrimonial_profiles fields
    const updates = [];
    const contactEmail = fixEmailTypo(r["Candidate or Parent Email"] || r["Email Address"]);
    if (contactEmail && !db.contact_email) updates.push(`contact_email = ${sqlStr(contactEmail)}`);

    const fatherName = r["Fathers Name"] || "";
    if (fatherName && !db.father_name) updates.push(`father_name = ${sqlStr(fatherName)}`);

    const fatherOcc = r["Fathers Profession"] || "";
    if (fatherOcc && !db.father_occupation) updates.push(`father_occupation = ${sqlStr(fatherOcc)}`);

    const motherName = r["Mothers Name"] || "";
    if (motherName && !db.mother_name) updates.push(`mother_name = ${sqlStr(motherName)}`);

    const motherOcc = r["Mothers Profession"] || "";
    if (motherOcc && !db.mother_occupation) updates.push(`mother_occupation = ${sqlStr(motherOcc)}`);

    const state = sheetIsIndia ? normalizeState(r["State / રાજ્ય"]) : "";
    if (state && !db.current_state) updates.push(`current_state = ${sqlStr(state)}`);

    const citizenshipVal = normalizeCitizenships(r["Your current passport/Citizenship"]);
    if (citizenshipVal && !db.citizenship) updates.push(`citizenship = ${sqlStr(citizenshipVal)}`);

    const roundedHeight = parseRoundedInt(r["Height in Cms"], 100, 250);
    if (roundedHeight && !db.height_cm) updates.push(`height_cm = ${roundedHeight}`);

    const roundedWeight = parseRoundedInt(r["Weight in Kgs"], 30, 250);
    if (roundedWeight && !db.weight_kg) updates.push(`weight_kg = ${roundedWeight}`);

    const birthCountry = r["Birth Country"] || "";
    if (birthCountry && !db.birth_country) updates.push(`birth_country = ${sqlStr(birthCountry)}`);

    const firstLang = r["First Language (default language)"] || r["First Language / રેગ્યુલર બોલતી ભાષા"] || "";
    if (firstLang && !db.first_language) updates.push(`first_language = ${sqlStr(firstLang)}`);

    const smoking = r["Smoking Habits"] || "";
    if (smoking && !db.smoking_habits) updates.push(`smoking_habits = ${sqlStr(smoking)}`);

    const drinking = r["Drinking"] || "";
    if (drinking && !db.drinking_habits) updates.push(`drinking_habits = ${sqlStr(drinking)}`);

    const healthParts = [r["Health Disclosure"], r["Disability if Any"] && r["Disability if Any"] !== "NA" ? `Disability: ${r["Disability if Any"]}` : ""].filter(Boolean);
    const health = healthParts.join(" | ");
    if (health && !db.health_disclosure) updates.push(`health_disclosure = ${sqlStr(health)}`);

    const empType = r["Employment Type"] || "";
    if (empType && !db.employment_type) updates.push(`employment_type = ${sqlStr(empType)}`);

    const whatsapp = r["Candidate or Parent Whatsapp Number"] || "";
    if (whatsapp && !db.whatsapp_number) updates.push(`whatsapp_number = ${sqlStr(whatsapp)}`);

    const phone = r["Candidate or Parent Phone Number"] || "";
    if (phone && !db.contact_number) updates.push(`contact_number = ${sqlStr(phone)}`);

    const ekda = r["What is your Ekda"] || "";
    if (ekda && !db.ekda) updates.push(`ekda = ${sqlStr(ekda)}`);

    const linkedin = r["Linkedin Profile URL. (Strongly recommended)"] || "";
    if (linkedin && !db.linkedin_url) updates.push(`linkedin_url = ${sqlStr(linkedin)}`);

    const partnerSummary = r["What other aspects are you looking for in Partner?"] || "";
    if (partnerSummary && !db.partner_preferences_summary) updates.push(`partner_preferences_summary = ${sqlStr(partnerSummary)}`);

    const nativePlace = r["Place of Birth (City, Town)"] || "";
    if (nativePlace && !db.native_place) updates.push(`native_place = ${sqlStr(nativePlace)}`);

    // Backfill true join date (created_at) from Google Sheet Timestamp
    const tsRaw = (r["Timestamp"] || "").trim();
    const tsMatch = tsRaw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (tsMatch) {
      const [, mo, d, y, hh = "0", mm = "0", ss = "0"] = tsMatch;
      const isoTs = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss))).toISOString();
      updates.push(`created_at = ${sqlStr(isoTs)}`);
    }

    if (updates.length > 0) {
      profilesBackfilled++;
      sqlLines.push(`UPDATE public.matrimonial_profiles SET ${updates.join(", ")} WHERE id = ${sqlStr(db.profile_id)};`);
    }

    // 3. Repair placeholder member names (e.g. "Member Member" / "Pending Verification") from Google Sheets
    if (fn && db.member_id && isPlaceholderName(db.first_name, db.last_name)) {
      namesRepaired++;
      sqlLines.push(
        `UPDATE public.members SET first_name = ${sqlStr(fn)}, last_name = ${sqlStr(ln || db.last_name || "Member")} WHERE id = ${sqlStr(db.member_id)} AND (lower(trim(coalesce(first_name, ''))) IN ('', 'member', 'pending', 'verification') OR lower(trim(coalesce(last_name, ''))) IN ('', 'member', 'verification'));`,
      );
    }

    // 3b. Restore onboarding_completed and missing member ekda / birth_place on canonical member rows
    if (db.member_id && !db.onboarding_completed) {
      onboardingRestored++;
      sqlLines.push(
        `UPDATE public.members SET onboarding_completed = true WHERE id = ${sqlStr(db.member_id)} AND onboarding_completed = false;`,
      );
    }
    if (db.member_id && ekda && !db.member_ekda) {
      memberFieldsRestored++;
      sqlLines.push(
        `UPDATE public.members SET ekda = ${sqlStr(ekda)} WHERE id = ${sqlStr(db.member_id)} AND (ekda IS NULL OR ekda = '');`,
      );
    }
    if (db.member_id && nativePlace && !db.member_birth_place) {
      memberFieldsRestored++;
      sqlLines.push(
        `UPDATE public.members SET birth_place = ${sqlStr(nativePlace)} WHERE id = ${sqlStr(db.member_id)} AND (birth_place IS NULL OR birth_place = '');`,
      );
    }

    // 4. Backfill birth date / month / year cleanly without fabricating -01-01 dates
    const parsedBirth = parseSheetBirth(r["Date of Birth"], r["Month Born"], r["Year Born"]);
    if (parsedBirth.dob && !db.dob) {
      dobBackfilled++;
      sqlLines.push(
        `UPDATE public.members SET dob = ${sqlStr(parsedBirth.dob)} WHERE id = ${sqlStr(db.member_id)} AND dob IS NULL;`,
      );
    } else if (!parsedBirth.dob && !db.dob && parsedBirth.birthYear) {
      dobBackfilled++;
      sqlLines.push(
        `UPDATE public.members SET birth_year = ${parsedBirth.birthYear}, birth_month = ${parsedBirth.birthMonth ?? "NULL"} WHERE id = ${sqlStr(db.member_id)} AND dob IS NULL;`,
      );
    }

    // 5. Backfill LinkedIn into members.social_links (single source of truth)
    if (linkedin && db.member_id && !db.has_member_linkedin) {
      linkedinBackfilled++;
      sqlLines.push(
        `UPDATE public.members SET social_links = COALESCE(social_links, '{}'::jsonb) || jsonb_build_object('linkedin', ${sqlStr(linkedin)}) WHERE id = ${sqlStr(db.member_id)};`,
      );
    }
  }

  sqlLines.push("COMMIT;");
  fs.writeFileSync(SQL_OUT_FILE, sqlLines.join("\n") + "\n", "utf8");

  console.log("\n=== BACKFILL PLAN SUMMARY ===");
  console.log(JSON.stringify({
    sheet_rows: sheetRows.length,
    matched_to_prod: matched,
    unmatched,
    unmatched_sample: unmatchedSample,
    auth_emails_backfilled: emailsBackfilled,
    auth_email_shared_parent_conflicts: emailConflicts,
    matrimonial_profiles_updated: profilesBackfilled,
    member_names_repaired: namesRepaired,
    onboarding_completed_restored: onboardingRestored,
    member_fields_restored: memberFieldsRestored,
    exact_dobs_updated: dobBackfilled,
    member_linkedin_social_links_updated: linkedinBackfilled,
  }, null, 2));
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
