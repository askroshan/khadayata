#!/usr/bin/env node
/**
 * Send `member_activation_reminder` emails to active members who have joined
 * but have a blank Last Login (`auth.users.last_sign_in_at IS NULL`).
 *
 * Defaults to DRY RUN (no emails sent). Pass `--send` to dispatch.
 *
 * Usage:
 *   SUPABASE_URL=https://khadayataonline.com/supabase \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/send-never-logged-in-reminders.mjs [--send] [--limit 50] [--delay-ms 1500]
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { pickInviteeName } from "../supabase/functions/send-email/templates.ts";

const args = process.argv.slice(2);
const shouldSend = args.includes("--send");
const limitIdx = args.indexOf("--limit");
const maxLimit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Infinity;
const delayIdx = args.indexOf("--delay-ms");
const delayMs = delayIdx >= 0 ? Number(args[delayIdx + 1]) : 1500;

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const TEST_EMAIL_RE = /@(khadayataonline\.com|test\.local|example\.com)$/i;
const statePath = "scripts/never-logged-in-reminder-state.json";

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listAllAuthUsers() {
  const users = [];
  let page = 1;
  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch = data?.users ?? [];
    users.push(...batch);
    if (batch.length < 1000) break;
    page++;
  }
  return users;
}

async function main() {
  const authUsers = await listAllAuthUsers();
  const neverLoggedInById = new Map();
  for (const u of authUsers) {
    if (!u.last_sign_in_at && u.email && !TEST_EMAIL_RE.test(u.email.trim())) {
      neverLoggedInById.set(u.id, u);
    }
  }

  const { data: members, error: mErr } = await admin
    .from("members")
    .select("id, user_id, first_name, last_name, email, global_id, suspended, blocked, is_deleted")
    .eq("is_deleted", false)
    .eq("suspended", false)
    .eq("blocked", false);
  if (mErr) throw mErr;

  let state = { sentIds: [], errors: [] };
  if (fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  }
  const sentSet = new Set(state.sentIds);

  const targets = [];
  for (const m of members ?? []) {
    if (!m.user_id || sentSet.has(m.id)) continue;
    const u = neverLoggedInById.get(m.user_id);
    if (!u) continue;
    const email = (u.email ?? m.email ?? "").trim().toLowerCase();
    if (!email || TEST_EMAIL_RE.test(email)) continue;
    const name = pickInviteeName(m, u.user_metadata ?? null);
    targets.push({
      memberId: m.id,
      email,
      name,
      globalId: m.global_id ?? "",
    });
  }

  const batch = targets.slice(0, Number.isFinite(maxLimit) ? maxLimit : targets.length);
  console.log(`Mode: ${shouldSend ? "LIVE SEND" : "DRY RUN"}`);
  console.log(`Total never-logged-in eligible members: ${targets.length} (batch: ${batch.length}, previously sent: ${sentSet.size})`);

  if (!shouldSend) {
    console.log("Sample recipients (first 10):");
    for (const t of batch.slice(0, 10)) {
      console.log(`  - ${t.name} <${t.email}>${t.globalId ? ` [${t.globalId}]` : ""}`);
    }
    console.log("Re-run with --send to dispatch.");
    return;
  }

  let sent = 0;
  let failed = 0;
  for (let i = 0; i < batch.length; i++) {
    const t = batch[i];
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
        },
        body: JSON.stringify({
          to: t.email,
          template: "member_activation_reminder",
          vars: {
            name: t.name,
            global_id: t.globalId,
            login_url: "https://khadayataonline.com/auth",
          },
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
      }
      sent++;
      state.sentIds.push(t.memberId);
    } catch (err) {
      failed++;
      state.errors.push({ memberId: t.memberId, email: t.email, error: err.message, at: new Date().toISOString() });
    }
    if ((i + 1) % 10 === 0 || i === batch.length - 1) {
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    }
    console.log(`[${i + 1}/${batch.length}] sent=${sent} failed=${failed}`);
    if (i < batch.length - 1 && delayMs > 0) await sleep(delayMs);
  }
  console.log(`DONE. sent=${sent} failed=${failed}`);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
