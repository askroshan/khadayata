/**
 * Owner deletes the matrimonial profile tied to their email.
 * The live row is archived first, then removed, and no longer shown.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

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

const PASS = "ArchivePass123!";
const createdIds: string[] = [];
const profileIds: string[] = [];

test.describe("matrimonial profile archive then delete", () => {
  test.skip(!isLocal || !SERVICE_KEY, "requires local Supabase with service role key");
  test.setTimeout(120_000);

  test.afterAll(async () => {
    if (profileIds.length) {
      await admin.from("matrimonial_profiles_archive").delete().in("source_profile_id", profileIds);
      await admin.from("matrimonial_profiles").delete().in("id", profileIds);
    }
    for (const id of createdIds) await admin.auth.admin.deleteUser(id).catch(() => undefined);
  });

  test("archives the email-tied profile and hides it from the site", async ({ page }) => {
    await page.addLocatorHandler(
      page.getByRole("button", { name: /Close for Today/i }),
      async (btn) => { await btn.click(); },
    );
    const stamp = Date.now();
    const email = `e2e-archive-${stamp}@example.com`;
    const lastName = `Zephyr${stamp}`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: PASS,
      email_confirm: true,
    });
    expect(createErr).toBeNull();
    const userId = created.user!.id;
    createdIds.push(userId);

    const { data: member, error: memberErr } = await admin
      .from("members")
      .select("id")
      .eq("user_id", userId)
      .single();
    expect(memberErr).toBeNull();
    const { error: nameErr } = await admin
      .from("members")
      .update({ first_name: "Kavya", last_name: lastName, email })
      .eq("id", member!.id);
    expect(nameErr).toBeNull();

    const { data: profile, error: profileErr } = await admin
      .from("matrimonial_profiles")
      .insert({
        member_id: member!.id,
        contact_email: email,
        visibility: "members",
        preferences: {},
        current_city: lastName,
      })
      .select("id")
      .single();
    expect(profileErr).toBeNull();
    profileIds.push(profile!.id);

    await page.goto("/matrimonial");
    const search = page.locator('input[placeholder*="Search" i]').first();
    await expect(search).toBeVisible({ timeout: 20_000 });
    await search.fill(lastName);
    await expect(page.getByText(lastName).first()).toBeVisible({ timeout: 15_000 });

    await page.goto("/auth");
    await page.getByLabel(/^Email$/i).fill(email);
    await page.getByLabel(/^Password$/i).fill(PASS);
    await page.getByRole("button", { name: /^Sign In$/i }).click();
    await expect(page).toHaveURL(/\/(dashboard|onboarding)/, { timeout: 20_000 });

    await page.goto("/matrimonial/manage");
    await page.getByRole("tab", { name: /My Profile/i }).click();
    await expect(page.getByRole("button", { name: /Delete my matrimonial profile/i })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /Delete my matrimonial profile/i }).click();
    await page.getByRole("button", { name: "Delete profile" }).click();
    await expect(page.getByText(/archived and removed/i).first()).toBeVisible({ timeout: 20_000 });

    await page.goto("/matrimonial");
    await search.fill(lastName);
    await expect(page.getByText(lastName)).toHaveCount(0);
    await page.goto("/matrimonial/manage");
    await expect(page.getByText(lastName)).toHaveCount(0);

    const { data: live } = await admin.from("matrimonial_profiles").select("id").eq("id", profile!.id);
    expect(live ?? []).toHaveLength(0);
    const { data: archived } = await admin
      .from("matrimonial_profiles_archive")
      .select("source_profile_id, contact_email")
      .eq("source_profile_id", profile!.id);
    expect(archived?.length).toBe(1);
    expect(archived?.[0].contact_email).toBe(email);
  });
});
