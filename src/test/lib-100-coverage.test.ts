import { describe, it, expect, vi, beforeEach } from "vitest";
import type { QueryClient } from "@tanstack/react-query";

const mockFrom = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import { buildSupabaseVerifyRedirectUrl } from "@/lib/auth-verify-redirect";
import {
  hasMemberPhoto,
  getInterstitialRequirements,
  calculateProfileCompleteness,
} from "@/lib/profile-completion";
import { isE2ETestMember, isPlaceholderMemberName } from "@/lib/test-members";
import {
  resolveMemberPhotoUrl,
  collectMatrimonialGalleryPhotos,
  buildUpdatedMatrimonialPhotos,
  removeMatrimonialGalleryPhoto,
} from "@/lib/member-photo";
import {
  invalidatePhotoRelatedQueries,
  syncMemberPhotoEverywhere,
  removeMemberMatrimonialGalleryPhoto,
} from "@/lib/member-photo-sync";
import {
  isIndiaMatrimonialProfile,
  parseSheetTimestamp,
  formatProfileLocation,
  categorizeLatestMatrimonialProfiles,
  type HomeMatrimonialRow,
} from "@/lib/matrimonial-blocks";
import { normalizeCitizenshipToken, parseCitizenships } from "@/lib/citizenship";
import { hasFullDob } from "@/lib/member-dob";

describe("auth-verify-redirect", () => {
  it("returns null when supabaseUrl is empty or invalid", () => {
    expect(buildSupabaseVerifyRedirectUrl("https://khadayataonline.com/auth/v1/verify?token=1", undefined)).toBeNull();
    expect(buildSupabaseVerifyRedirectUrl("https://khadayataonline.com/auth/v1/verify?token=1", "   ")).toBeNull();
    expect(buildSupabaseVerifyRedirectUrl("not-a-url", "https://khadayataonline.com/supabase")).toBeNull();
  });

  it("returns null when target matches current origin and pathname (loop guard)", () => {
    expect(
      buildSupabaseVerifyRedirectUrl(
        "https://khadayataonline.com/auth/v1/verify?token=abc",
        "https://khadayataonline.com/",
      ),
    ).toBeNull();
  });

  it("rewrites legacy verify URL to configured supabase base and sets redirect_to for recovery", () => {
    const signupUrl = buildSupabaseVerifyRedirectUrl(
      "https://khadayataonline.com/auth/v1/verify?token=abc&type=signup",
      "https://khadayataonline.com/supabase/",
    );
    expect(signupUrl).toBe("https://khadayataonline.com/supabase/auth/v1/verify?token=abc&type=signup");

    const recoveryUrl = buildSupabaseVerifyRedirectUrl(
      "https://khadayataonline.com/auth/v1/verify?token=xyz&type=recovery",
      "https://khadayataonline.com/supabase",
    );
    expect(recoveryUrl).toContain("https://khadayataonline.com/supabase/auth/v1/verify?");
    expect(recoveryUrl).toContain("redirect_to=https%3A%2F%2Fkhadayataonline.com%2Freset-password");
  });
});

describe("profile-completion", () => {
  it("hasMemberPhoto checks non-empty photo_url", () => {
    expect(hasMemberPhoto(null)).toBe(false);
    expect(hasMemberPhoto({ photo_url: "   " })).toBe(false);
    expect(hasMemberPhoto({ photo_url: "https://example.com/a.jpg" })).toBe(true);
  });

  it("getInterstitialRequirements evaluates all checklist flags", () => {
    expect(getInterstitialRequirements(null)).toEqual({
      needsOnboardingOrChapter: true,
      needsPhoto: true,
      needsDob: true,
      needsProfile: true,
      needsGlobalId: true,
    });

    expect(
      getInterstitialRequirements({
        onboarding_completed: true,
        chapter_id: "ch-1",
        photo_url: "https://example.com/a.jpg",
        dob: "1995-05-15",
        global_id: "KHD-CHICAGO-95-000001-7",
        verification_level: 1,
      }),
    ).toEqual({
      needsOnboardingOrChapter: false,
      needsPhoto: false,
      needsDob: false,
      needsProfile: false,
      needsGlobalId: false,
    });
  });

  it("calculateProfileCompleteness computes percentage across 14 fields", () => {
    const empty = calculateProfileCompleteness({
      member: null,
      hasSocialHandle: false,
      educationCount: 0,
      employmentCount: 0,
      skillsCount: 0,
      languagesCount: 0,
    });
    expect(empty).toEqual({
      percentage: 0,
      missingPhoto: true,
      completedCount: 0,
      totalCount: 14,
    });

    const full = calculateProfileCompleteness({
      member: {
        first_name: "Aarav",
        last_name: "Shah",
        gender: "Male",
        dob: "1995-05-15",
        chapter_id: "ch-1",
        birth_place: "Ahmedabad",
        photo_url: "https://example.com/a.jpg",
      },
      currentCountryId: "c-1",
      currentCityId: "city-1",
      hasSocialHandle: true,
      educationCount: 1,
      employmentCount: 1,
      skillsCount: 2,
      languagesCount: 2,
    });
    expect(full).toEqual({
      percentage: 100,
      missingPhoto: false,
      completedCount: 14,
      totalCount: 14,
    });
  });
});

describe("test-members", () => {
  it("identifies E2E test members and placeholder names", () => {
    expect(isE2ETestMember({ first_name: "E2E" })).toBe(true);
    expect(isE2ETestMember({ first_name: "  e2e " })).toBe(true);
    expect(isE2ETestMember({ first_name: null })).toBe(false);
    expect(isE2ETestMember({ first_name: "Aarav" })).toBe(false);

    expect(isPlaceholderMemberName(null)).toBe(true);
    expect(isPlaceholderMemberName(undefined)).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "", last_name: "Shah" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "Pending", last_name: "Verification" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "Member", last_name: "Member" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "Aarav", last_name: "Shah" })).toBe(false);
    expect(isPlaceholderMemberName({ first_name: "Aarav", last_name: "Member" })).toBe(false);
  });
});

describe("member-photo", () => {
  it("resolveMemberPhotoUrl prefers canonical photo_url then falls back to array", () => {
    expect(resolveMemberPhotoUrl(" https://a.com/1.jpg ", ["https://a.com/2.jpg"])).toBe("https://a.com/1.jpg");
    expect(resolveMemberPhotoUrl("  ", [null, "  ", "https://a.com/2.jpg"])).toBe("https://a.com/2.jpg");
    expect(resolveMemberPhotoUrl(null, [null, ""])).toBeNull();
    expect(resolveMemberPhotoUrl(null, null)).toBeNull();
  });

  it("collectMatrimonialGalleryPhotos deduplicates canonical and profile photos", () => {
    expect(
      collectMatrimonialGalleryPhotos("https://a.com/1.jpg", [
        "https://a.com/1.jpg",
        " https://a.com/2.jpg ",
        null,
        "",
        "https://a.com/2.jpg",
      ]),
    ).toEqual(["https://a.com/1.jpg", "https://a.com/2.jpg"]);
    expect(collectMatrimonialGalleryPhotos(null, null)).toEqual([]);
  });

  it("buildUpdatedMatrimonialPhotos replaces primary and preserves unique extras", () => {
    expect(buildUpdatedMatrimonialPhotos("   ", ["https://a.com/1.jpg"])).toEqual([]);
    expect(
      buildUpdatedMatrimonialPhotos(
        "https://a.com/new.jpg?v=2",
        [
          "https://a.com/old.jpg",
          "https://a.com/old.jpg?v=1",
          "https://a.com/new.jpg?v=1",
          "https://a.com/extra.jpg",
          "https://a.com/extra.jpg",
          null,
          "",
        ],
        "https://a.com/old.jpg",
      ),
    ).toEqual(["https://a.com/new.jpg?v=2", "https://a.com/extra.jpg"]);
    expect(buildUpdatedMatrimonialPhotos("https://a.com/new.jpg", null, null)).toEqual(["https://a.com/new.jpg"]);
  });

  it("removeMatrimonialGalleryPhoto removes target URL and handles non-array", () => {
    expect(removeMatrimonialGalleryPhoto("https://a.com/1.jpg", null)).toEqual([]);
    expect(
      removeMatrimonialGalleryPhoto("https://a.com/1.jpg", [
        "https://a.com/1.jpg",
        " https://a.com/2.jpg ",
        null,
        "",
      ]),
    ).toEqual(["https://a.com/2.jpg"]);
  });
});

describe("member-photo-sync", () => {
  beforeEach(() => {
    mockFrom.mockReset();
  });

  it("invalidatePhotoRelatedQueries invalidates all photo query keys", () => {
    const invalidateQueries = vi.fn();
    invalidatePhotoRelatedQueries({ invalidateQueries } as unknown as QueryClient);
    expect(invalidateQueries).toHaveBeenCalledTimes(10);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["member"] });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["admin-matrimonial-profiles"] });
  });

  it("syncMemberPhotoEverywhere validates memberId and propagates member update error", async () => {
    await expect(
      syncMemberPhotoEverywhere({ memberId: "", newPhotoUrl: "https://a.com/1.jpg" }),
    ).rejects.toThrow("Member record is required");

    mockFrom.mockReturnValueOnce({
      update: () => ({ eq: async () => ({ error: new Error("member fail") }) }),
    });
    await expect(
      syncMemberPhotoEverywhere({ memberId: "m1", newPhotoUrl: "https://a.com/1.jpg" }),
    ).rejects.toThrow("member fail");
  });

  it("syncMemberPhotoEverywhere looks up active profile when matrimonialProfileId is omitted", async () => {
    const invalidateQueries = vi.fn();
    mockFrom
      .mockReturnValueOnce({
        update: () => ({ eq: async () => ({ error: null }) }),
      })
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: "mp-1", photos: ["https://a.com/old.jpg", "https://a.com/extra.jpg"] },
              }),
            }),
          }),
        }),
      })
      .mockReturnValueOnce({
        update: () => ({ eq: async () => ({ error: null }) }),
      });

    await syncMemberPhotoEverywhere({
      memberId: "m1",
      newPhotoUrl: "https://a.com/new.jpg",
      previousPhotoUrl: "https://a.com/old.jpg",
      queryClient: { invalidateQueries } as unknown as QueryClient,
    });
    expect(invalidateQueries).toHaveBeenCalledTimes(10);
  });

  it("syncMemberPhotoEverywhere handles no active profile and matrimonial update error", async () => {
    // No active profile, no queryClient
    mockFrom
      .mockReturnValueOnce({
        update: () => ({ eq: async () => ({ error: null }) }),
      })
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null }),
            }),
          }),
        }),
      });
    await syncMemberPhotoEverywhere({ memberId: "m1", newPhotoUrl: "https://a.com/new.jpg" });

    // Explicit profileId with update error
    mockFrom
      .mockReturnValueOnce({
        update: () => ({ eq: async () => ({ error: null }) }),
      })
      .mockReturnValueOnce({
        update: () => ({ eq: async () => ({ error: new Error("mat fail") }) }),
      });
    await expect(
      syncMemberPhotoEverywhere({
        memberId: "m1",
        newPhotoUrl: "https://a.com/new.jpg",
        matrimonialProfileId: "mp-1",
        existingPhotos: ["https://a.com/old.jpg"],
      }),
    ).rejects.toThrow("mat fail");
  });

  it("removeMemberMatrimonialGalleryPhoto updates photos and handles errors", async () => {
    const invalidateQueries = vi.fn();
    mockFrom.mockReturnValueOnce({
      update: () => ({ eq: async () => ({ error: null }) }),
    });
    const res = await removeMemberMatrimonialGalleryPhoto({
      profileId: "mp-1",
      photoUrlToRemove: "https://a.com/1.jpg",
      existingPhotos: ["https://a.com/1.jpg", "https://a.com/2.jpg"],
      queryClient: { invalidateQueries } as unknown as QueryClient,
    });
    expect(res).toEqual(["https://a.com/2.jpg"]);
    expect(invalidateQueries).toHaveBeenCalledTimes(10);

    // Without queryClient + error path
    mockFrom.mockReturnValueOnce({
      update: () => ({ eq: async () => ({ error: new Error("remove fail") }) }),
    });
    await expect(
      removeMemberMatrimonialGalleryPhoto({
        profileId: "mp-1",
        photoUrlToRemove: "https://a.com/1.jpg",
        existingPhotos: ["https://a.com/1.jpg"],
      }),
    ).rejects.toThrow("remove fail");
  });
});

describe("matrimonial-blocks", () => {
  it("isIndiaMatrimonialProfile treats blank, India, and IN as India", () => {
    expect(isIndiaMatrimonialProfile({ country: null })).toBe(true);
    expect(isIndiaMatrimonialProfile({ country: "  " })).toBe(true);
    expect(isIndiaMatrimonialProfile({ country: "India" })).toBe(true);
    expect(isIndiaMatrimonialProfile({ country: "IN" })).toBe(true);
    expect(isIndiaMatrimonialProfile({ country: "United States" })).toBe(false);
  });

  it("parseSheetTimestamp parses US sheet dates, ISO dates, and rejects invalid", () => {
    expect(parseSheetTimestamp(null)).toBeNull();
    expect(parseSheetTimestamp("   ")).toBeNull();
    expect(parseSheetTimestamp("5/15/2026 14:30:05")).toBe("2026-05-15T14:30:05.000Z");
    expect(parseSheetTimestamp("5/15/2026")).toBe("2026-05-15T00:00:00.000Z");
    expect(parseSheetTimestamp("2026-05-15T10:00:00Z")).toBe("2026-05-15T10:00:00.000Z");
    expect(parseSheetTimestamp("not-a-timestamp")).toBeNull();
  });

  it("formatProfileLocation joins non-empty parts or falls back", () => {
    expect(formatProfileLocation({ current_city: "Chicago", current_state: "IL", country: "USA" })).toBe(
      "Chicago, IL, USA",
    );
    expect(formatProfileLocation({ current_city: null, current_state: " ", country: null })).toBe(
      "Location not specified",
    );
  });

  it("categorizeLatestMatrimonialProfiles buckets into 4 groups with photo priority and filters", () => {
    const mkRow = (overrides: Partial<HomeMatrimonialRow>): HomeMatrimonialRow => ({
      id: "r1",
      created_at: "2026-05-01T00:00:00Z",
      current_city: "Ahmedabad",
      current_state: "Gujarat",
      country: "India",
      visa_type: null,
      photos: null,
      member: {
        first_name: "Aarav",
        last_name: "Shah",
        gender: "Male",
        dob: "1995-05-15",
        photo_url: "https://a.com/1.jpg",
      },
      ...overrides,
    });

    const rows: HomeMatrimonialRow[] = [
      mkRow({ id: "ib-photo", country: "India", member: { first_name: "Aarav", last_name: "Shah", gender: "Male", dob: "1995-01-01", photo_url: "https://a.com/1.jpg" } }),
      mkRow({ id: "ib-nophoto", created_at: "2026-05-02T00:00:00Z", country: "India", member: { first_name: "Dev", last_name: "Patel", gender: "Male", dob: "1996-01-01", photo_url: null } }),
      mkRow({ id: "ig-photo", country: "India", member: { first_name: "Diya", last_name: "Shah", gender: "Female", dob: "1997-01-01", photo_url: "https://a.com/2.jpg" } }),
      mkRow({ id: "nb-photo", country: "USA", visa_type: " H1B ", member: { first_name: "Rohan", last_name: "Mehta", gender: "Male", dob: "1994-01-01", photo_url: "https://a.com/3.jpg" } }),
      mkRow({ id: "ng-nophoto", country: "Canada", visa_type: "  ", member: { first_name: "Neha", last_name: "Desai", gender: "Female", dob: "1998-01-01", photo_url: null } }),
      // Filtered out rows: duplicate id, null member, E2E member, placeholder, unknown gender
      mkRow({ id: "ib-photo" }),
      mkRow({ id: "no-member", member: null }),
      mkRow({ id: "e2e", member: { first_name: "E2E", last_name: "User", gender: "Male", dob: "1995-01-01", photo_url: null } }),
      mkRow({ id: "unknown-gender", member: { first_name: "Sam", last_name: "Shah", gender: "Other", dob: "1995-01-01", photo_url: null } }),
    ];

    const blocks = categorizeLatestMatrimonialProfiles(rows, 2);
    expect(blocks.indianBoys.map((x) => x.id)).toEqual(["ib-photo", "ib-nophoto"]);
    expect(blocks.indianGirls.map((x) => x.id)).toEqual(["ig-photo"]);
    expect(blocks.nriBoys.map((x) => x.id)).toEqual(["nb-photo"]);
    expect(blocks.nriBoys[0].visaStatus).toBe("H1B");
    expect(blocks.nriGirls.map((x) => x.id)).toEqual(["ng-nophoto"]);
    expect(blocks.nriGirls[0].visaStatus).toBeNull();
  });
});

describe("citizenship & member-dob remaining edge cases", () => {
  it("normalizeCitizenshipToken returns trimmed unknown values and empty for blank", () => {
    expect(normalizeCitizenshipToken("  ")).toBe("");
    expect(normalizeCitizenshipToken("France")).toBe("France");
    expect(parseCitizenships(["France", "france", ""])).toEqual(["France"]);
  });

  it("hasFullDob rejects invalid calendar dates and unrecognized strings", () => {
    expect(hasFullDob({ dob: "2026-02-31" })).toBe(false);
    expect(hasFullDob({ dob: "not-a-date" })).toBe(false);
  });
});
