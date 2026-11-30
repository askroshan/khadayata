import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import { signInAs } from "./helpers/auth";
import { E2E_ACCOUNTS } from "../src/test/helpers/e2e-accounts";

const CHAPTER_ADMIN_EMAIL = E2E_ACCOUNTS.chapterAdmin.email;
const CHAPTER_ADMIN_MEMBER_ID = "f6aa4eea-4552-4093-b8a0-a352cc6b4273";
const CHAPTER_ADMIN_MP_ID = "5d733543-2918-42c5-a101-d5a925655177";

function runLocalSql(sql: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_khadayata-local",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-tAc",
      sql,
    ],
    { encoding: "utf8" },
  ).trim();
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Generates a valid solid-color RGBA PNG buffer (portrait 200x300) for real upload & canvas crop tests. */
function makePortraitPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = 1 + width * 4;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = rgb[0];
      raw[px + 1] = rgb[1];
      raw[px + 2] = rgb[2];
      raw[px + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function dismissDailyInterstitialIfOpen(page: import("@playwright/test").Page) {
  const closeBtn = page.getByRole("button", { name: /Close for Today/i });
  if (await closeBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await closeBtn.click();
  }
}

test.describe.serial("Candidate Photo Upload, Replace & Gallery Removal E2E", () => {
  let originalMemberPhotoSql = "NULL";
  let originalMpPhotosSql = "'{}'::text[]";

  test.beforeEach(async ({ page }) => {
    await page.addLocatorHandler(
      page.getByRole("button", { name: /Close for Today/i }),
      async (btn) => { await btn.click(); },
    );
  });

  test.beforeAll(() => {
    const rawMemberPhoto = runLocalSql(
      `SELECT COALESCE(quote_literal(photo_url), 'NULL') FROM public.members WHERE id = '${CHAPTER_ADMIN_MEMBER_ID}';`,
    );
    const rawMpPhotos = runLocalSql(
      `SELECT COALESCE(quote_literal(photos::text) || '::text[]', '''{}''::text[]') FROM public.matrimonial_profiles WHERE id = '${CHAPTER_ADMIN_MP_ID}';`,
    );
    originalMemberPhotoSql = rawMemberPhoto || "NULL";
    originalMpPhotosSql = rawMpPhotos || "'{}'::text[]";
  });

  test.afterAll(() => {
    // Non-destructive state restoration (zero DELETE FROM)
    runLocalSql(
      `UPDATE public.members SET photo_url = ${originalMemberPhotoSql} WHERE id = '${CHAPTER_ADMIN_MEMBER_ID}';
       UPDATE public.matrimonial_profiles SET photos = ${originalMpPhotosSql} WHERE id = '${CHAPTER_ADMIN_MP_ID}';`,
    );
  });

  test("1. /profile: visible photo button uploads cropped photo cleanly and syncs to matrimonial_profiles", async ({ page }) => {
    await signInAs(page, CHAPTER_ADMIN_EMAIL);
    await page.goto("/profile");
    await dismissDailyInterstitialIfOpen(page);

    const actionBtn = page.getByRole("button", { name: /Upload Photo|Change Photo/i }).first();
    await expect(actionBtn).toBeVisible({ timeout: 15_000 });

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "portrait-one.png",
      mimeType: "image/png",
      buffer: makePortraitPng(200, 300, [180, 60, 80]),
    });

    const cropDialog = page.getByRole("dialog");
    await expect(cropDialog.getByText(/Crop & Preview Avatar/i)).toBeVisible({ timeout: 10_000 });
    await cropDialog.getByRole("button", { name: /Zoom in/i }).click();
    await cropDialog.getByRole("button", { name: /Save Avatar/i }).click();

    await expect(page.getByText(/Photo uploaded!/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Upload failed/i)).toHaveCount(0);

    await page.reload({ waitUntil: "networkidle" });
    await dismissDailyInterstitialIfOpen(page);

    const avatarImg = page.getByAltText("Avatar").first();
    await expect(avatarImg).toBeVisible({ timeout: 15_000 });
    const src1 = await avatarImg.getAttribute("src");
    expect(src1).toContain("/avatars/");
    const naturalWidth = await avatarImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalWidth).toBeGreaterThan(0);

    const dbCheck = runLocalSql(
      `SELECT (m.photo_url = mp.photos[1])::text
       FROM public.members m
       JOIN public.matrimonial_profiles mp ON mp.member_id = m.id
       WHERE mp.id = '${CHAPTER_ADMIN_MP_ID}';`,
    );
    expect(dbCheck).toBe("true");
  });

  test("2. /matrimonial/manage My Profile tab: replacing existing photo (upsert overwrite) updates both tables", async ({ page }) => {
    await signInAs(page, CHAPTER_ADMIN_EMAIL);
    await page.goto("/matrimonial/manage");
    await dismissDailyInterstitialIfOpen(page);

    await page.getByRole("tab", { name: /My Profile/i }).click();
    const avatarBefore = page.getByAltText("Avatar").first();
    await expect(avatarBefore).toBeVisible({ timeout: 15_000 });
    const beforeSrc = await avatarBefore.getAttribute("src");

    const changeBtn = page.getByRole("button", { name: /Change Photo/i }).first();
    await expect(changeBtn).toBeVisible();

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "portrait-two.png",
      mimeType: "image/png",
      buffer: makePortraitPng(200, 300, [40, 120, 180]),
    });

    const cropDialog = page.getByRole("dialog");
    await expect(cropDialog.getByText(/Crop & Preview Avatar/i)).toBeVisible({ timeout: 10_000 });
    await cropDialog.getByRole("button", { name: /Save Avatar/i }).click();

    await expect(page.getByText(/Photo uploaded!/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Upload failed/i)).toHaveCount(0);

    const avatarAfter = page.getByAltText("Avatar").first();
    await expect(avatarAfter).not.toHaveAttribute("src", beforeSrc!, { timeout: 10_000 });
    const afterSrc = await avatarAfter.getAttribute("src");
    expect(afterSrc).toBeTruthy();

    await page.reload({ waitUntil: "networkidle" });
    await dismissDailyInterstitialIfOpen(page);
    await page.getByRole("tab", { name: /My Profile/i }).click();
    const persistedAvatar = page.getByAltText("Avatar").first();
    await expect(persistedAvatar).toHaveAttribute("src", afterSrc!, { timeout: 15_000 });
    const naturalWidth = await persistedAvatar.evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalWidth).toBeGreaterThan(0);

    const dbCounts = runLocalSql(
      `SELECT (m.photo_url = mp.photos[1])::text || ':' || array_length(mp.photos, 1)::text
       FROM public.members m
       JOIN public.matrimonial_profiles mp ON mp.member_id = m.id
       WHERE mp.id = '${CHAPTER_ADMIN_MP_ID}';`,
    );
    expect(dbCounts).toBe("true:1");
  });

  test("3. Own /matrimonial/:id detail page: candidate can replace photo and remove stale extra gallery photo", async ({ page }) => {
    await signInAs(page, CHAPTER_ADMIN_EMAIL);

    // Seed an extra gallery photo alongside primary photo (non-destructive UPDATE)
    const currentPrimary = runLocalSql(
      `SELECT photo_url FROM public.members WHERE id = '${CHAPTER_ADMIN_MEMBER_ID}';`,
    );
    const staleExtra = `${currentPrimary.split("?")[0]}?stale=999`;
    runLocalSql(
      `UPDATE public.matrimonial_profiles
       SET photos = ARRAY[${"'" + currentPrimary.replace(/'/g, "''") + "'"}, ${"'" + staleExtra.replace(/'/g, "''") + "'"}]
       WHERE id = '${CHAPTER_ADMIN_MP_ID}';`,
    );

    await page.goto(`/matrimonial/${CHAPTER_ADMIN_MP_ID}`);
    await dismissDailyInterstitialIfOpen(page);

    await expect(page.getByRole("button", { name: /Change Photo/i }).first()).toBeVisible({ timeout: 15_000 });
    const removeBtn = page.getByRole("button", { name: /^Remove$/i }).first();
    await expect(removeBtn).toBeVisible({ timeout: 10_000 });
    await removeBtn.click();
    await expect(page.getByText(/Photo removed from gallery/i)).toBeVisible({ timeout: 10_000 });

    // Upload third photo directly from /matrimonial/:id
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "portrait-three.png",
      mimeType: "image/png",
      buffer: makePortraitPng(200, 300, [60, 160, 90]),
    });

    const cropDialog = page.getByRole("dialog");
    await expect(cropDialog.getByText(/Crop & Preview Avatar/i)).toBeVisible({ timeout: 10_000 });
    await cropDialog.getByRole("button", { name: /Save Avatar/i }).click();
    await expect(page.getByText(/Photo uploaded!/i).first()).toBeVisible({ timeout: 20_000 });

    await page.reload({ waitUntil: "networkidle" });
    await dismissDailyInterstitialIfOpen(page);
    const heroImg = page.getByAltText("Avatar").first();
    await expect(heroImg).toBeVisible({ timeout: 15_000 });
    const naturalWidth = await heroImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalWidth).toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: /^Remove$/i })).toHaveCount(0);
  });

  test("4. Mobile 375px viewport: photo upload button is visible and meets 44px touch target without hover", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signInAs(page, CHAPTER_ADMIN_EMAIL);

    await page.goto("/profile");
    await dismissDailyInterstitialIfOpen(page);
    const profileBtn = page.getByRole("button", { name: /Change Photo|Upload Photo/i }).first();
    await expect(profileBtn).toBeVisible({ timeout: 15_000 });
    const profileBox = await profileBtn.boundingBox();
    expect(profileBox).not.toBeNull();
    expect(profileBox!.height).toBeGreaterThanOrEqual(44);

    await page.goto("/matrimonial/manage");
    await dismissDailyInterstitialIfOpen(page);
    await page.getByRole("tab", { name: /My Profile/i }).click();
    const matBtn = page.getByRole("button", { name: /Change Photo|Upload Photo/i }).first();
    await expect(matBtn).toBeVisible({ timeout: 15_000 });
    const matBox = await matBtn.boundingBox();
    expect(matBox).not.toBeNull();
    expect(matBox!.height).toBeGreaterThanOrEqual(44);
  });
});
