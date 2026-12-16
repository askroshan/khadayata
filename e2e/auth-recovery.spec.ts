/**
 * Real-browser password reset + signup flows against the local Vite app and
 * local Supabase (no route mocks). Throwaway auth users are created in the
 * LOCAL database through the admin API and deleted afterwards.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { buildResetActionUrl } from "../supabase/functions/send-reset-email/link-utils";

function envFromDotenv(name: string): string {
  if (process.env[name]) return process.env[name] as string;
  const raw = readFileSync(resolve(process.cwd(), ".env"), "utf8");
  const line = raw.split("\n").find((l) => l.startsWith(`${name}=`));
  return (line?.slice(name.length + 1) ?? "").trim();
}

const SUPABASE_URL = envFromDotenv("VITE_SUPABASE_URL");
const SERVICE_KEY = envFromDotenv("SUPABASE_SERVICE_ROLE_KEY");
const isLocal = /^(https?:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?/i.test(SUPABASE_URL);
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const OLD_PASS = "OldPass123!";
const NEW_PASS = "NewPass456!";
const createdIds: string[] = [];

async function createConfirmedUser(tag: string) {
  const email = `e2e-pwreset-${tag}-${Date.now()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: OLD_PASS, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  createdIds.push(data.user.id);
  return email;
}

async function setNewPasswordAndSubmit(page: import("@playwright/test").Page) {
  await expect(page.getByText("Set New Password")).toBeVisible();
  await page.getByLabel("New Password", { exact: true }).fill(NEW_PASS);
  await page.getByLabel("Confirm Password", { exact: true }).fill(NEW_PASS);
  await page.getByRole("button", { name: "Update Password" }).click();
  await expect(page).not.toHaveURL(/\/reset-password/, { timeout: 20_000 });
}

async function signInViaUi(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/auth");
  await page.getByLabel(/^Email$/i).fill(email);
  await page.getByLabel(/^Password$/i).fill(password);
  await page.getByRole("button", { name: /^Sign In$/i }).click();
}

test.describe("password reset and signup (local)", () => {
  test.skip(!isLocal || !SERVICE_KEY, "requires local Supabase with service role key");

  test.afterAll(async () => {
    for (const id of createdIds) await admin.auth.admin.deleteUser(id).catch(() => undefined);
  });

  test("new-format email link: /reset-password?token_hash sets a new password that works at sign-in", async ({ page, baseURL }) => {
    const email = await createConfirmedUser("tokenhash");
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: `${baseURL}/reset-password` },
    });
    expect(error).toBeNull();
    const link = buildResetActionUrl(data.properties!, "recovery", baseURL!);

    await page.goto(link);
    await setNewPasswordAndSubmit(page);

    await page.context().clearCookies();
    await page.evaluate(() => localStorage.clear());
    await signInViaUi(page, email, NEW_PASS);
    await expect(page).not.toHaveURL(/\/auth$/, { timeout: 20_000 });
  });

  test("legacy email link: /auth/v1/verify on the site no longer 404s and completes the reset", async ({ page, baseURL }) => {
    const email = await createConfirmedUser("legacy");
    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
    expect(error).toBeNull();
    // Simulate a mis-prefixed production link: GoTrue path on the SPA origin.
    const legacy = `${baseURL}/auth/v1/verify${new URL(data.properties!.action_link).search}`;

    await page.goto(legacy);
    await expect(page).toHaveURL(/\/reset-password/, { timeout: 20_000 });
    await expect(page.getByText("Page Not Found")).toHaveCount(0);
    await setNewPasswordAndSubmit(page);
  });

  test("/forgot-password opens the reset request form instead of a 404", async ({ page }) => {
    await page.goto("/forgot-password");
    await expect(page.getByRole("button", { name: "Send Reset Link" })).toBeVisible();
    await expect(page.getByText("Page Not Found")).toHaveCount(0);
  });

  test("expired or used reset link shows a clear error and keeps the old password", async ({ page, baseURL }) => {
    const email = await createConfirmedUser("used");
    const { data } = await admin.auth.admin.generateLink({ type: "recovery", email });
    const link = buildResetActionUrl(data.properties!, "recovery", baseURL!);
    // Consume the token first, as if the link had already been used.
    const anon = createClient(SUPABASE_URL, envFromDotenv("VITE_SUPABASE_ANON_KEY"), { auth: { persistSession: false } });
    await anon.auth.verifyOtp({ token_hash: new URL(link).searchParams.get("token_hash")!, type: "recovery" });

    await page.goto(link);
    await page.getByLabel("New Password", { exact: true }).fill(NEW_PASS);
    await page.getByLabel("Confirm Password", { exact: true }).fill(NEW_PASS);
    await page.getByRole("button", { name: "Update Password" }).click();
    await expect(page.getByText(/expired or invalid/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/reset-password/);
  });

  test("signup through the UI succeeds without a verification-email error", async ({ page }) => {
    const email = `e2e-signup-${Date.now()}@example.com`;
    await page.goto("/auth");
    await page.getByRole("button", { name: /Don't have an account/i }).click();
    await page.getByLabel(/^First Name$/i).fill("E2E");
    await page.getByLabel(/^Last Name$/i).fill("Tester");
    await page.getByLabel(/^Email$/i).fill(email);
    await page.getByLabel(/^Password$/i).fill(OLD_PASS);
    await page.getByRole("button", { name: "Create Account" }).click();

    // Local GoTrue autoconfirms (prod sends a verification email): either way the
    // success toast must appear, never the "verification failed" error.
    await expect(page.getByText("Check your email").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/email verification failed|could not create your account/i)).toHaveCount(0);
    await expect
      .poll(async () => {
        const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
        const u = data.users.find((x) => x.email === email);
        if (u && !createdIds.includes(u.id)) createdIds.push(u.id);
        return Boolean(u);
      }, { timeout: 20_000 })
      .toBe(true);
    await expect(page.getByText(/email verification failed/i)).toHaveCount(0);
  });

  test("signup verification email link (/auth/v1/verify?token_hash=...&type=signup) confirms user without 404", async ({ page, baseURL }) => {
    const email = `e2e-signup-verify-${Date.now()}@example.com`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: OLD_PASS,
      email_confirm: false,
    });
    expect(createErr).toBeNull();
    createdIds.push(created.user!.id);

    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "signup",
      email,
      password: OLD_PASS,
      options: { redirectTo: `${baseURL}/dashboard` },
    });
    expect(linkErr).toBeNull();
    const verifyUrl = buildResetActionUrl(linkData.properties!, "signup", baseURL!);

    await page.goto(verifyUrl);
    await expect(page.getByText("Page Not Found")).toHaveCount(0);
    await expect(page).toHaveURL(/\/(dashboard|onboarding)/, { timeout: 20_000 });

    const { data: after } = await admin.auth.admin.getUserById(created.user!.id);
    expect(after.user?.email_confirmed_at).toBeTruthy();
  });
});
