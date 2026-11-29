#!/usr/bin/env node
/**
 * Verify all unactivated matrimonial profile emails via production `verify-email`
 * edge function and (when DRY_RUN !== "true") send invite emails via `send-email`
 * (Acumbamail primary, EmailIT fallback) confirming delivery for each recipient.
 *
 * Required env vars:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   SUPABASE_ANON_KEY
 * Optional env vars:
 *   DRY_RUN=true|false (default: true)
 *   SITE_URL=https://khadayataonline.com
 */

import fs from "node:fs";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const ANON_KEY = process.env.SUPABASE_ANON_KEY || SERVICE_ROLE_KEY;
const DRY_RUN = (process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const SITE_URL = (process.env.SITE_URL || "https://khadayataonline.com").replace(/\/$/, "");
const CANDIDATES_FILE = process.env.CANDIDATES_FILE || "";

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error("ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  process.exit(1);
}

const restHeaders = {
  apikey: SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
  "Content-Type": "application/json",
};

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { ok: res.ok, status: res.status, data };
}

async function listAllAuthUsers() {
  const users = [];
  let page = 1;
  while (true) {
    const { ok, status, data } = await fetchJson(
      `${SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=1000`,
      { headers: restHeaders },
    );
    if (!ok) {
      throw new Error(`Failed to list auth users (HTTP ${status}): ${JSON.stringify(data)}`);
    }
    const batch = Array.isArray(data?.users) ? data.users : [];
    users.push(...batch);
    if (batch.length < 1000) break;
    page += 1;
  }
  return users;
}

async function fetchMatrimonialMembers() {
  const url = `${SUPABASE_URL}/rest/v1/matrimonial_profiles?select=id,member_id,deleted_at,members:members!matrimonial_profiles_member_id_fkey!inner(id,user_id,first_name,last_name,onboarding_completed)&deleted_at=is.null`;
  const { ok, status, data } = await fetchJson(url, { headers: restHeaders });
  if (!ok) {
    throw new Error(`Failed to fetch matrimonial_profiles (HTTP ${status}): ${JSON.stringify(data)}`);
  }
  return Array.isArray(data) ? data : [];
}

async function verifyEmailOnProd(email) {
  let res;
  for (let attempt = 1; attempt <= 2; attempt++) {
    res = await fetchJson(`${SUPABASE_URL}/functions/v1/verify-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: ANON_KEY,
        Authorization: `Bearer ${ANON_KEY}`,
      },
      body: JSON.stringify({ email }),
    });
    if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const { ok, status, data } = res;
  return {
    httpStatus: status,
    allowed: Boolean(data?.allowed && ok),
    score: data?.score ?? null,
    risk: data?.risk ?? "unknown",
    result: data?.result ?? "unknown",
    is_disposable: Boolean(data?.is_disposable),
    reason: data?.reason ?? data?.error ?? (ok ? "verified" : `HTTP ${status}`),
  };
}

async function generateInviteLink(email, hasAuthUser) {
  const type = hasAuthUser ? "recovery" : "invite";
  const { ok, status, data } = await fetchJson(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: restHeaders,
    body: JSON.stringify({
      type,
      email,
      redirect_to: `${SITE_URL}/reset-password`,
    }),
  });
  if (!ok || !data?.action_link) {
    throw new Error(`generate_link(${type}) failed (HTTP ${status}): ${JSON.stringify(data)}`);
  }
  return { actionLink: data.action_link, type };
}

async function sendInviteEmail({ email, firstName, actionLink }) {
  const { ok, status, data } = await fetchJson(`${SUPABASE_URL}/functions/v1/send-email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: ANON_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      to: email,
      template: "invite_member",
      variables: {
        name: firstName || "Member",
        inviter_name: "Khadayata Online Team",
        invite_url: actionLink,
      },
    }),
  });
  return {
    ok: ok && Boolean(data?.ok !== false),
    status,
    provider: data?.provider ?? "unknown",
    fallbackUsed: Boolean(data?.fallback_used),
    error: ok ? null : (data?.error ?? JSON.stringify(data)),
  };
}

async function main() {
  console.log(`=== Matrimonial Email Verification & Invite (${DRY_RUN ? "DRY RUN" : "LIVE SEND"}) ===`);
  let rows = [];
  if (CANDIDATES_FILE) {
    rows = JSON.parse(fs.readFileSync(CANDIDATES_FILE, "utf8"));
  } else {
    const [profiles, authUsers] = await Promise.all([
      fetchMatrimonialMembers(),
      listAllAuthUsers(),
    ]);
    const authById = new Map();
    for (const u of authUsers) {
      if (u.id) authById.set(u.id, u);
    }
    rows = profiles.map((p) => {
      const m = p.members;
      const authUser = (m?.user_id && authById.get(m.user_id)) || null;
      return {
        profile_id: p.id,
        member_id: m?.id,
        user_id: m?.user_id,
        first_name: m?.first_name,
        last_name: m?.last_name,
        onboarding_completed: m?.onboarding_completed,
        email: authUser?.email || "",
        last_sign_in_at: authUser?.last_sign_in_at || null,
      };
    });
  }

  const seenEmails = new Set();
  const skippedActive = [];
  const skippedNoEmail = [];
  const candidates = [];

  for (const r of rows) {
    const rawEmail = (r.email || "").trim().toLowerCase();
    if (!rawEmail) {
      skippedNoEmail.push({ profile_id: r.profile_id, name: `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim() });
      continue;
    }
    if (seenEmails.has(rawEmail)) continue;
    seenEmails.add(rawEmail);

    if (r.last_sign_in_at) {
      skippedActive.push({ email: rawEmail, name: `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim(), last_sign_in_at: r.last_sign_in_at });
      continue;
    }

    candidates.push({
      profile_id: r.profile_id,
      member_id: r.member_id,
      email: rawEmail,
      first_name: (r.first_name || "").trim(),
      last_name: (r.last_name || "").trim(),
      hasAuthUser: Boolean(r.user_id),
    });
  }

  console.log(`Total active matrimonial profiles: ${rows.length}`);
  console.log(`Skipped (no email): ${skippedNoEmail.length}`);
  console.log(`Skipped (already signed in): ${skippedActive.length}`);
  console.log(`Eligible unactivated emails to verify: ${candidates.length}`);

  const verified = [];
  const rejected = [];
  const delivered = [];
  const failedDelivery = [];

  for (const c of candidates) {
    const v = await verifyEmailOnProd(c.email);
    const entry = {
      email: c.email,
      name: `${c.first_name} ${c.last_name}`.trim(),
      ...v,
    };

    if (!v.allowed) {
      rejected.push(entry);
      console.log(`[REJECTED] ${c.email} | score=${v.score} risk=${v.risk} result=${v.result} reason=${v.reason}`);
      continue;
    }

    verified.push(entry);
    console.log(`[VERIFIED] ${c.email} | score=${v.score} risk=${v.risk} result=${v.result}`);

    if (!DRY_RUN) {
      try {
        const { actionLink, type } = await generateInviteLink(c.email, c.hasAuthUser);
        const delivery = await sendInviteEmail({
          email: c.email,
          firstName: c.first_name,
          actionLink,
        });
        if (delivery.ok) {
          delivered.push({ ...entry, linkType: type, provider: delivery.provider, fallbackUsed: delivery.fallbackUsed });
          console.log(`  -> [DELIVERED] ${c.email} via ${delivery.provider} (link=${type})`);
        } else {
          failedDelivery.push({ ...entry, error: delivery.error, status: delivery.status });
          console.error(`  -> [DELIVERY FAILED] ${c.email}: HTTP ${delivery.status} ${delivery.error}`);
        }
      } catch (err) {
        failedDelivery.push({ ...entry, error: err.message });
        console.error(`  -> [ERROR] ${c.email}: ${err.message}`);
      }
    }
  }

  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify({
    dry_run: DRY_RUN,
    total_profiles: rows.length,
    skipped_no_email: skippedNoEmail.length,
    skipped_already_signed_in: skippedActive.length,
    eligible_checked: candidates.length,
    verified_count: verified.length,
    rejected_count: rejected.length,
    delivered_count: delivered.length,
    failed_delivery_count: failedDelivery.length,
    rejected,
    failed_delivery: failedDelivery,
  }, null, 2));

  if (!DRY_RUN && failedDelivery.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
