import { test, expect, type Page } from "@playwright/test";
import { signInAs } from "./helpers/auth";
import { E2E_ACCOUNTS } from "../src/test/helpers/e2e-accounts";

async function dismissDailyCheckIn(page: Page) {
  const closeBtn = page.getByRole("button", { name: /Close for Today/i });
  try {
    await closeBtn.waitFor({ state: "visible", timeout: 5_000 });
    await closeBtn.click();
    await expect(closeBtn).toBeHidden({ timeout: 5_000 });
  } catch {
    // Dialog is shown at most once per day and may not appear
  }
}

async function readLastLoginCells(page: Page): Promise<string[]> {
  const headers = await page.locator("table thead th").allInnerTexts();
  const lastLoginIdx = headers.findIndex((h) => /Last Login/i.test(h));
  expect(lastLoginIdx).toBeGreaterThan(-1);

  return page.locator("table tbody tr").evaluateAll(
    (rows, colIdx) =>
      rows.map((r) => {
        const cell = r.querySelectorAll("td")[colIdx];
        return cell ? (cell.getAttribute("title") ?? cell.textContent?.trim() ?? "") : "";
      }),
    lastLoginIdx,
  );
}

test.describe("Admin Members Last Login sorting", () => {
  test("Global Admin sees Last Login sorted latest-first by default and can toggle ascending", async ({ page }) => {
    await signInAs(page, E2E_ACCOUNTS.globalAdmin.email);
    await page.goto("/admin?tab=members");
    await dismissDailyCheckIn(page);

    const lastLoginHeader = page.getByRole("columnheader", { name: /Last Login/i });
    await expect(lastLoginHeader).toBeVisible({ timeout: 20_000 });
    await expect(lastLoginHeader).toHaveAttribute("aria-sort", "descending");

    // Wait for member rows and RPC timestamps to resolve (no loading dashes on first row)
    await expect(async () => {
      const cells = await readLastLoginCells(page);
      expect(cells.length).toBeGreaterThan(0);
      expect(cells[0]).not.toBe("—");
      expect(cells[0]).not.toBe("Never");
    }).toPass({ timeout: 20_000 });

    const descValues = await readLastLoginCells(page);
    let seenNeverDesc = false;
    let prevMs = Infinity;
    for (const val of descValues) {
      if (val === "Never" || val === "—") {
        seenNeverDesc = true;
        continue;
      }
      expect(seenNeverDesc).toBe(false);
      const ms = Date.parse(val);
      expect(Number.isNaN(ms)).toBe(false);
      expect(ms).toBeLessThanOrEqual(prevMs);
      prevMs = ms;
    }

    // Toggle to ascending -> oldest logged in first, Never still after timestamps
    await page.getByRole("button", { name: /Last Login/i }).click();
    await expect(lastLoginHeader).toHaveAttribute("aria-sort", "ascending");

    const ascValues = await readLastLoginCells(page);
    let seenNeverAsc = false;
    let prevAscMs = -Infinity;
    for (const val of ascValues) {
      if (val === "Never" || val === "—") {
        seenNeverAsc = true;
        continue;
      }
      expect(seenNeverAsc).toBe(false);
      const ms = Date.parse(val);
      expect(Number.isNaN(ms)).toBe(false);
      expect(ms).toBeGreaterThanOrEqual(prevAscMs);
      prevAscMs = ms;
    }
  });

  test("Chapter Admin does not see Last Login column", async ({ page }) => {
    await signInAs(page, E2E_ACCOUNTS.chapterAdmin.email);
    await page.goto("/admin?tab=members");
    await dismissDailyCheckIn(page);

    await expect(page.getByRole("heading", { name: /Admin Dashboard/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("table thead th", { hasText: /Joined/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("columnheader", { name: /Last Login/i })).toHaveCount(0);
  });
});
