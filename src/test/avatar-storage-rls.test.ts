import { describe, it, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { E2E_ACCOUNTS, E2E_PASSWORD } from "@/test/helpers/e2e-accounts";

const url = process.env.VITE_SUPABASE_URL ?? import.meta.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY;

const TINY_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

describe("Storage RLS for avatars & matrimonial-photos (live local DB)", () => {
  it("authenticated member can upload and upsert-overwrite own avatar and matrimonial photos, and cannot write to another user's folder", async () => {
    const client = createClient(url, anonKey);
    const { data: authData, error: authError } = await client.auth.signInWithPassword({
      email: E2E_ACCOUNTS.member.email,
      password: E2E_PASSWORD,
    });
    expect(authError).toBeNull();
    const userId = authData.user?.id;
    expect(userId).toBeTruthy();

    const avatarPath = `${userId}/avatar-rls-test.webp`;
    const matPath = `${userId}/gallery-rls-test.webp`;
    const otherUserPath = `00000000-0000-0000-0000-000000000000/hack.webp`;

    try {
      // 1. Initial upload to avatars
      const firstAvatar = await client.storage
        .from("avatars")
        .upload(avatarPath, new Blob([TINY_PNG], { type: "image/png" }), {
          upsert: true,
          contentType: "image/png",
        });
      expect(firstAvatar.error).toBeNull();

      // 2. Second upload (upsert overwrite) — requires SELECT + INSERT + UPDATE RLS
      const secondAvatar = await client.storage
        .from("avatars")
        .upload(avatarPath, new Blob([TINY_PNG], { type: "image/png" }), {
          upsert: true,
          contentType: "image/png",
        });
      expect(secondAvatar.error).toBeNull();

      // 3. Initial upload + upsert overwrite to matrimonial-photos
      const firstMat = await client.storage
        .from("matrimonial-photos")
        .upload(matPath, new Blob([TINY_PNG], { type: "image/png" }), {
          upsert: true,
          contentType: "image/png",
        });
      expect(firstMat.error).toBeNull();

      const secondMat = await client.storage
        .from("matrimonial-photos")
        .upload(matPath, new Blob([TINY_PNG], { type: "image/png" }), {
          upsert: true,
          contentType: "image/png",
        });
      expect(secondMat.error).toBeNull();

      // 4. Cross-user upload must be rejected by RLS
      const crossAvatar = await client.storage
        .from("avatars")
        .upload(otherUserPath, new Blob([TINY_PNG], { type: "image/png" }), {
          upsert: true,
          contentType: "image/png",
        });
      expect(crossAvatar.error).toBeTruthy();

      const crossMat = await client.storage
        .from("matrimonial-photos")
        .upload(otherUserPath, new Blob([TINY_PNG], { type: "image/png" }), {
          upsert: true,
          contentType: "image/png",
        });
      expect(crossMat.error).toBeTruthy();
    } finally {
      await client.storage.from("avatars").remove([avatarPath]);
      await client.storage.from("matrimonial-photos").remove([matPath]);
      await client.auth.signOut();
    }
  }, 30_000);
});
