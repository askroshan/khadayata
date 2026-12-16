/**
 * Create one account, sign in with that password, and reject a second signup
 * for the same email (including a case-only change). Throwaway local users only.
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

const PASS = "SignupPass123!";
const createdIds: string[] = [];

async function clearSession(page: import("@playwright/test").Page) {
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
}

async function signUpViaUi(page: import("@playwright/test").Page, email: string) {
  await page.goto("/auth");
  const signupToggle = page.getByRole("button", { name: /Don't have an account/i });
  await expect(signupToggle).toBeVisible({ timeout: 20_000 });
  await signupToggle.click();
  await expect(page.getByRole("button", { name: "Create Account" })).toBeVisible();
  await page.getByLabel(/^First Name$/i).fill("E2E");
  await page.getByLabel(/^Last Name$/i).fill("Signup");
  await page.getByLabel(/^Email$/i).fill(email);
  await page.getByLabel(/^Password$/i).fill(PASS);
  await page.getByRole("button", { name: "Create Account" }).click();
}

test.describe("account signup and login", () => {
  test.skip(!isLocal || !SERVICE_KEY, "requires local Supabase with service role key");
  test.setTimeout(120_000);

  test.afterAll(async () => {
    for (const id of createdIds) await admin.auth.admin.deleteUser(id).catch(() => undefined);
  });

  test("creates one account, signs in, and rejects a duplicate email", async ({ page, baseURL }) => {
    // Local edge runtime intentionally omits external EMAILIT_API_KEY / ACUMBAMAIL_AUTH_TOKEN
    // so tests never send real emails; bypass only the external email-deliverability check
    // while keeping GoTrue /auth/v1/signup and Postgres handle_new_user() 100% live.
    await page.route("**/functions/v1/verify-email", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ allowed: true, score: 100, risk: "low", result: "safe", is_disposable: false }),
      }),
    );
    const email = `e2e-signup-login-${Date.now()}@example.com`;
    await signUpViaUi(page, email);

    await expect(page.getByText(/could not create your account|email verification failed/i)).toHaveCount(0);

    const stayedForEmail = await page.getByText("Check your email").first().isVisible({ timeout: 20_000 }).catch(() => false);
    let confirmed = false;
    await expect
      .poll(async () => {
        const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
        const u = data.users.find((x) => x.email?.toLowerCase() === email);
        if (u && !createdIds.includes(u.id)) createdIds.push(u.id);
        confirmed = Boolean(u?.email_confirmed_at);
        return Boolean(u);
      }, { timeout: 20_000 })
      .toBe(true);

    if (stayedForEmail && !confirmed) {
      const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
        type: "signup",
        email,
        password: PASS,
        options: { redirectTo: `${baseURL}/dashboard` },
      });
      expect(linkErr).toBeNull();
      await page.goto(buildResetActionUrl(linkData.properties!, "signup", baseURL!));
      await expect(page).toHaveURL(/\/(dashboard|onboarding)/, { timeout: 20_000 });
    } else if (!stayedForEmail) {
      await expect(page).not.toHaveURL(/\/auth$/, { timeout: 20_000 });
    }

    await clearSession(page);
    await page.goto("/auth");
    await page.getByLabel(/^Email$/i).fill(email);
    await page.getByLabel(/^Password$/i).fill(PASS);
    await page.getByRole("button", { name: /^Sign In$/i }).click();
    await expect(page).toHaveURL(/\/(dashboard|onboarding)/, { timeout: 20_000 });

    await clearSession(page);
    await signUpViaUi(page, email);
    await expect(page.getByText("An account with this email already exists. Sign in instead.").first()).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/auth/);
    await expect(page.getByText("Check your email")).toHaveCount(0);

    await signUpViaUi(page, email.toUpperCase());
    await expect(page.getByText("An account with this email already exists. Sign in instead.").first()).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/auth/);
    await expect(page.getByText("Check your email")).toHaveCount(0);

    const { data: listed } = await admin.auth.admin.listUsers({ perPage: 1000 });
    const matches = listed.users.filter((u) => u.email?.toLowerCase() === email);
    expect(matches).toHaveLength(1);
    if (matches[0] && !createdIds.includes(matches[0].id)) createdIds.push(matches[0].id);

    const { count } = await admin
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("user_id", matches[0].id);
    expect(count).toBe(1);
  });
});
