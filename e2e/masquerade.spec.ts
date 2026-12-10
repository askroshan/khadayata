import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { signInAs } from "./helpers/auth";
import { E2E_ACCOUNTS } from "../src/test/helpers/e2e-accounts";

function envFromDotenv(name: string): string {
  if (process.env[name]) return process.env[name] as string;
  const raw = readFileSync(resolve(process.cwd(), ".env"), "utf8");
  const line = raw.split("\n").find((entry) => entry.startsWith(`${name}=`));
  return (line?.slice(name.length + 1) ?? "").trim().replace(/^["']|["']$/g, "");
}

/** Local seed scripts assign auth ids that differ from the cafe UUIDs in SQL fixtures. */
async function memberUserId(): Promise<string> {
  const admin = createClient(envFromDotenv("VITE_SUPABASE_URL"), envFromDotenv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin
    .from("members")
    .select("user_id")
    .eq("email", E2E_ACCOUNTS.member.email)
    .limit(1);
  const userId = data?.[0]?.user_id;
  if (error || typeof userId !== "string" || !userId) {
    throw new Error(error?.message ?? "member fixture has no user id");
  }
  return userId;
}

async function dismissDailyCheckIn(page: Page) {
  const closeBtn = page.getByRole("button", { name: /Close for Today/i });
  try {
    await closeBtn.waitFor({ state: "visible", timeout: 5_000 });
    await closeBtn.click();
    await expect(closeBtn).toBeHidden({ timeout: 5_000 });
  } catch {
    // Shown at most once per day.
  }
}

test.describe("Global Admin masquerade", () => {
  test("acts as a member and switches back to the admin session", async ({ page }) => {
    const memberUser = await memberUserId();
    const abandon = page.waitForResponse(
      (res) =>
        res.url().includes("/functions/v1/masquerade") &&
        (res.request().postData() ?? "").includes('"action":"abandon"'),
      { timeout: 20_000 },
    );
    await signInAs(page, E2E_ACCOUNTS.globalAdmin.email);
    await abandon;
    await page.goto("/admin?tab=members");
    await dismissDailyCheckIn(page);

    await page.getByLabel("Act as user ID").fill(memberUser);
    await page.getByRole("button", { name: "Act as user" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Act as this member" }).click();
    await dismissDailyCheckIn(page);

    const banner = page.getByRole("status");
    await expect(banner).toContainText(`You are acting as ${memberUser}`, { timeout: 20_000 });
    await expect(banner).toContainText("Changes are saved as this member.");

    await page.getByRole("button", { name: "Switch back to admin" }).click();
    await dismissDailyCheckIn(page);
    await expect(banner).toBeHidden({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Access Denied" })).toHaveCount(0);
    await expect(page.getByRole("banner").getByText(E2E_ACCOUNTS.globalAdmin.email)).toBeVisible();
  });

  test("a chapter admin cannot start a masquerade", async ({ page }) => {
    await signInAs(page, E2E_ACCOUNTS.chapterAdmin.email);
    await page.goto("/admin?tab=members");
    await dismissDailyCheckIn(page);
    await expect(page.getByRole("columnheader", { name: "Name" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel("Act as user ID")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Act as this member" })).toHaveCount(0);
  });
});
