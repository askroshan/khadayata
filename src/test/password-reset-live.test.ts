/**
 * Live password-reset and signup-verification tests against the local
 * Supabase stack (GoTrue + edge runtime). Creates throwaway auth users in the
 * LOCAL database only and deletes them afterwards. Never point this suite at
 * production (AGENTS.md 3.1).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildResetActionUrl } from "../../supabase/functions/send-reset-email/link-utils";
import { buildSupabaseVerifyRedirectUrl } from "@/lib/auth-verify-redirect";

function envFromDotenv(name: string): string {
  if (process.env[name]) return process.env[name] as string;
  const raw = readFileSync(resolve(__dirname, "../../.env"), "utf8");
  const line = raw.split("\n").find((l) => l.startsWith(`${name}=`));
  return (line?.slice(name.length + 1) ?? "").trim();
}

const SUPABASE_URL = envFromDotenv("VITE_SUPABASE_URL");
const ANON_KEY = envFromDotenv("VITE_SUPABASE_ANON_KEY");
const SERVICE_KEY = envFromDotenv("SUPABASE_SERVICE_ROLE_KEY");
const SPA_ORIGIN = "http://127.0.0.1:8080";
const OLD_PASS = "OldPass123!";
const NEW_PASS = "NewPass456!";

const isLocal = /^(https?:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?/i.test(SUPABASE_URL);

const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;
const anonClient = () => createClient(SUPABASE_URL, ANON_KEY, opts);

/** Rewrites a GoTrue action_link onto the SPA origin, as a mis-prefixed production link would look. */
function asSpaLegacyLink(actionLink: string): string {
  const u = new URL(actionLink);
  return `${SPA_ORIGIN}/auth/v1/verify${u.search}`;
}

describe.skipIf(!isLocal || !SERVICE_KEY)("password reset + signup verification (live local GoTrue)", () => {
  let admin: SupabaseClient;
  const createdUserIds: string[] = [];
  const stamp = Date.now();

  async function createUser(email: string, confirmed: boolean) {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: OLD_PASS,
      email_confirm: confirmed,
    });
    if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
    createdUserIds.push(data.user.id);
    return data.user;
  }

  beforeAll(() => {
    admin = createClient(SUPABASE_URL, SERVICE_KEY, opts);
  });

  afterAll(async () => {
    for (const id of createdUserIds) {
      await admin.auth.admin.deleteUser(id).catch(() => undefined);
    }
  });

  it("recovery: token_hash link verifies, sets new password, and old password stops working", async () => {
    const email = `pwreset-live-${stamp}-a@example.com`;
    await createUser(email, true);

    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: `${SPA_ORIGIN}/reset-password` },
    });
    expect(error).toBeNull();

    const link = buildResetActionUrl(data.properties!, "recovery", SPA_ORIGIN);
    const parsed = new URL(link);
    expect(parsed.origin).toBe(SPA_ORIGIN);
    expect(parsed.pathname).toBe("/reset-password");
    expect(parsed.searchParams.get("type")).toBe("recovery");
    const tokenHash = parsed.searchParams.get("token_hash")!;
    expect(tokenHash).toBeTruthy();

    const client = anonClient();
    const verified = await client.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
    expect(verified.error).toBeNull();
    expect(verified.data.session).toBeTruthy();

    const updated = await client.auth.updateUser({ password: NEW_PASS });
    expect(updated.error).toBeNull();

    const okLogin = await anonClient().auth.signInWithPassword({ email, password: NEW_PASS });
    expect(okLogin.error).toBeNull();
    const oldLogin = await anonClient().auth.signInWithPassword({ email, password: OLD_PASS });
    expect(oldLogin.error).not.toBeNull();

    // One-time token: reusing the same link must fail.
    const reuse = await anonClient().auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
    expect(reuse.error).not.toBeNull();
  });

  it("recovery: legacy /auth/v1/verify link on the SPA origin is forwarded to GoTrue and lands on /reset-password", async () => {
    const email = `pwreset-live-${stamp}-b@example.com`;
    await createUser(email, true);
    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
    expect(error).toBeNull();

    const target = buildSupabaseVerifyRedirectUrl(asSpaLegacyLink(data.properties!.action_link), SUPABASE_URL);
    expect(target).not.toBeNull();
    expect(target!.startsWith(`${SUPABASE_URL}/auth/v1/verify?`)).toBe(true);

    const res = await fetch(target!, { redirect: "manual" });
    expect([302, 303]).toContain(res.status);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith(`${SPA_ORIGIN}/reset-password`)).toBe(true);
    expect(location).toMatch(/access_token=/);
    expect(location).toMatch(/type=recovery/);
  });

  it("signup: verification link (forwarded legacy path) confirms the email and signs the user in", async () => {
    const email = `pwreset-live-${stamp}-c@example.com`;
    const user = await createUser(email, false);
    expect(user.email_confirmed_at ?? null).toBeNull();

    const { data, error } = await admin.auth.admin.generateLink({
      type: "signup",
      email,
      password: OLD_PASS,
      options: { redirectTo: `${SPA_ORIGIN}/dashboard` },
    });
    expect(error).toBeNull();

    const target = buildSupabaseVerifyRedirectUrl(asSpaLegacyLink(data.properties!.action_link), SUPABASE_URL);
    const res = await fetch(target!, { redirect: "manual" });
    expect([302, 303]).toContain(res.status);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith(`${SPA_ORIGIN}/dashboard`)).toBe(true);
    expect(location).toMatch(/access_token=/);

    const { data: after } = await admin.auth.admin.getUserById(user.id);
    expect(after.user?.email_confirmed_at).toBeTruthy();
    const login = await anonClient().auth.signInWithPassword({ email, password: OLD_PASS });
    expect(login.error).toBeNull();
  });

  it("signup: direct token_hash verification link confirms the email and signs the user in", async () => {
    const email = `pwreset-live-${stamp}-c2@example.com`;
    const user = await createUser(email, false);
    expect(user.email_confirmed_at ?? null).toBeNull();

    const { data, error } = await admin.auth.admin.generateLink({
      type: "signup",
      email,
      password: OLD_PASS,
      options: { redirectTo: `${SPA_ORIGIN}/dashboard` },
    });
    expect(error).toBeNull();

    const link = buildResetActionUrl(data.properties!, "signup", SPA_ORIGIN);
    const parsed = new URL(link);
    expect(parsed.origin).toBe(SPA_ORIGIN);
    expect(parsed.pathname).toBe("/auth/v1/verify");
    expect(parsed.searchParams.get("type")).toBe("signup");
    const tokenHash = parsed.searchParams.get("token_hash")!;
    expect(tokenHash).toBeTruthy();

    const verified = await anonClient().auth.verifyOtp({ token_hash: tokenHash, type: "signup" });
    expect(verified.error).toBeNull();
    expect(verified.data.session).toBeTruthy();

    const { data: after } = await admin.auth.admin.getUserById(user.id);
    expect(after.user?.email_confirmed_at).toBeTruthy();
    const login = await anonClient().auth.signInWithPassword({ email, password: OLD_PASS });
    expect(login.error).toBeNull();
  });

  it("send-reset-email (live edge function): signup for an already-confirmed email returns 200, not 500", async () => {
    const email = `pwreset-live-${stamp}-d@example.com`;
    await createUser(email, true);
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-reset-email`, {
      method: "POST",
      headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, type: "signup", redirect_origin: SPA_ORIGIN }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.already_confirmed).toBe(true);
  });

  it("send-reset-email (live edge function): recovery for an existing user issues a recovery token", async () => {
    const email = `pwreset-live-${stamp}-e@example.com`;
    const user = await createUser(email, true);
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-reset-email`, {
      method: "POST",
      headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, type: "recovery", redirect_origin: SPA_ORIGIN }),
    });
    // Local outbound email is disabled (DISABLE_OUTBOUND_EMAIL), so delivery may be
    // refused (502). The recovery token must still have been issued by generateLink.
    expect([200, 502]).toContain(res.status);
    const { data } = await admin.auth.admin.getUserById(user.id);
    expect((data.user as { recovery_sent_at?: string } | null)?.recovery_sent_at).toBeTruthy();
  });

  it("send-reset-email (live edge function): unknown email returns 200 without revealing existence", async () => {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-reset-email`, {
      method: "POST",
      headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email: `nobody-${stamp}@example.invalid`, type: "recovery" }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
  });
});
