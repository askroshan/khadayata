import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  resolveMemberPhotoUrl,
  collectMatrimonialGalleryPhotos,
  buildUpdatedMatrimonialPhotos,
  removeMatrimonialGalleryPhoto,
} from "@/lib/member-photo";
import {
  hasMemberPhoto,
  getInterstitialRequirements,
  calculateProfileCompleteness,
} from "@/lib/profile-completion";
import { ProfileCompletionInterstitial } from "@/components/ProfileCompletionInterstitial";

const mockAuthState: { user: { id: string } | null } = {
  user: { id: "user-1" },
};

const mockMemberState: {
  member: {
    id: string;
    onboarding_completed: boolean;
    chapter_id: string | null;
    photo_url: string | null;
    dob?: string | null;
    birth_year?: number | null;
    birth_month?: number | null;
    global_id: string | null;
    verification_level: number;
  } | null;
} = {
  member: null,
};

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("@/hooks/useMember", () => ({
  useMember: () => ({
    member: mockMemberState.member,
    isLoading: false,
    updateMember: { mutateAsync: vi.fn() },
  }),
}));

describe("member-photo single source of truth helpers", () => {
  it("prioritizes member.photo_url over matrimonial photos[0] when both exist and differ", () => {
    expect(
      resolveMemberPhotoUrl("https://cdn.example.com/canonical-avatar.webp", [
        "https://cdn.example.com/legacy-mat.jpg",
      ]),
    ).toBe("https://cdn.example.com/canonical-avatar.webp");
  });

  it("trims whitespace and falls back to photos[0] when member.photo_url is null or blank", () => {
    expect(
      resolveMemberPhotoUrl("   ", [null, "  https://cdn.example.com/mat-1.jpg  "]),
    ).toBe("https://cdn.example.com/mat-1.jpg");
    expect(
      resolveMemberPhotoUrl(null, ["https://cdn.example.com/mat-1.jpg"]),
    ).toBe("https://cdn.example.com/mat-1.jpg");
  });

  it("returns null when neither member.photo_url nor fallbackPhotos has a valid URL", () => {
    expect(resolveMemberPhotoUrl(null, [])).toBeNull();
    expect(resolveMemberPhotoUrl("", [null, "  "])).toBeNull();
  });

  it("collectMatrimonialGalleryPhotos puts member.photo_url first and deduplicates entries", () => {
    expect(
      collectMatrimonialGalleryPhotos(
        "https://cdn.example.com/avatar.webp",
        [
          "https://cdn.example.com/avatar.webp",
          "https://cdn.example.com/extra-1.jpg",
          "",
          "https://cdn.example.com/extra-1.jpg",
          null,
        ],
      ),
    ).toEqual([
      "https://cdn.example.com/avatar.webp",
      "https://cdn.example.com/extra-1.jpg",
    ]);
  });

  it("buildUpdatedMatrimonialPhotos replaces primary photo, drops stale primary/legacy duplicate, and keeps extra gallery photos", () => {
    expect(
      buildUpdatedMatrimonialPhotos(
        "https://cdn.example.com/avatars/u1/avatar.webp?t=200",
        [
          "https://cdn.example.com/matrimonial-photos/u1/profile.jpg",
          "https://cdn.example.com/avatars/u1/avatar.webp?t=100",
          "https://cdn.example.com/matrimonial-photos/u1/extra-2.jpg",
        ],
        "https://cdn.example.com/avatars/u1/avatar.webp?t=100",
      ),
    ).toEqual([
      "https://cdn.example.com/avatars/u1/avatar.webp?t=200",
      "https://cdn.example.com/matrimonial-photos/u1/extra-2.jpg",
    ]);
  });

  it("removeMatrimonialGalleryPhoto removes only the specified photo URL", () => {
    expect(
      removeMatrimonialGalleryPhoto(
        "https://cdn.example.com/matrimonial-photos/u1/extra-1.jpg",
        [
          "https://cdn.example.com/avatars/u1/avatar.webp?t=200",
          "https://cdn.example.com/matrimonial-photos/u1/extra-1.jpg",
          "https://cdn.example.com/matrimonial-photos/u1/extra-2.jpg",
        ],
      ),
    ).toEqual([
      "https://cdn.example.com/avatars/u1/avatar.webp?t=200",
      "https://cdn.example.com/matrimonial-photos/u1/extra-2.jpg",
    ]);
  });
});

describe("profile-completion helpers", () => {
  it("hasMemberPhoto validates non-empty photo_url", () => {
    expect(hasMemberPhoto(null)).toBe(false);
    expect(hasMemberPhoto({ photo_url: null })).toBe(false);
    expect(hasMemberPhoto({ photo_url: "   " })).toBe(false);
    expect(hasMemberPhoto({ photo_url: "https://cdn.example.com/a.webp" })).toBe(true);
  });

  it("getInterstitialRequirements marks profile incomplete when photo_url is missing even after onboarding", () => {
    expect(
      getInterstitialRequirements({
        onboarding_completed: true,
        chapter_id: "ch-1",
        photo_url: null,
        dob: "1996-05-15",
        global_id: "KHD-USTXDAL-26-000001-H",
        verification_level: 1,
      }),
    ).toEqual({
      needsOnboardingOrChapter: false,
      needsPhoto: true,
      needsDob: false,
      needsProfile: true,
      needsGlobalId: false,
    });
  });

  it("getInterstitialRequirements marks needsDob when only partial birth_year was imported", () => {
    expect(
      getInterstitialRequirements({
        onboarding_completed: true,
        chapter_id: "ch-1",
        photo_url: "https://cdn.example.com/a.webp",
        dob: null,
        birth_year: 1996,
        birth_month: null,
        global_id: "KHD-USTXDAL-26-000001-H",
        verification_level: 1,
      }),
    ).toEqual({
      needsOnboardingOrChapter: false,
      needsPhoto: false,
      needsDob: true,
      needsProfile: true,
      needsGlobalId: false,
    });
  });

  it("getInterstitialRequirements marks everything complete when onboarding, chapter, photo, full dob, and verification exist", () => {
    expect(
      getInterstitialRequirements({
        onboarding_completed: true,
        chapter_id: "ch-1",
        photo_url: "https://cdn.example.com/a.webp",
        dob: "1996-05-15",
        global_id: "KHD-USTXDAL-26-000001-H",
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

  it("calculateProfileCompleteness includes photo_url as 1 of 14 fields so profiles without photo cannot reach 100%", () => {
    const baseInput = {
      member: {
        first_name: "Aarav",
        last_name: "Shah",
        gender: "Male",
        dob: "1996-05-15",
        chapter_id: "ch-1",
        birth_place: "Ahmedabad",
        photo_url: null as string | null,
      },
      currentCountryId: "in",
      currentCityId: "ahm",
      hasSocialHandle: true,
      educationCount: 1,
      employmentCount: 1,
      skillsCount: 1,
      languagesCount: 1,
    };

    const withoutPhoto = calculateProfileCompleteness(baseInput);
    expect(withoutPhoto.totalCount).toBe(14);
    expect(withoutPhoto.completedCount).toBe(13);
    expect(withoutPhoto.missingPhoto).toBe(true);
    expect(withoutPhoto.percentage).toBe(93);

    const withPhoto = calculateProfileCompleteness({
      ...baseInput,
      member: { ...baseInput.member, photo_url: "https://cdn.example.com/a.webp" },
    });
    expect(withPhoto.completedCount).toBe(14);
    expect(withPhoto.missingPhoto).toBe(false);
    expect(withPhoto.percentage).toBe(100);
  });
});

describe("ProfileCompletionInterstitial", () => {
  beforeEach(() => {
    localStorage.clear();
    mockAuthState.user = { id: "user-1" };
    mockMemberState.member = null;
  });

  it("reads member from useMember() and prompts to upload a profile photo when photo_url is missing", () => {
    mockMemberState.member = {
      id: "m-1",
      onboarding_completed: true,
      chapter_id: "ch-1",
      photo_url: null,
      dob: "1996-05-15",
      global_id: "KHD-USTXDAL-26-000001-H",
      verification_level: 1,
    };

    render(
      <MemoryRouter>
        <ProfileCompletionInterstitial />
      </MemoryRouter>,
    );

    expect(screen.getByText("Upload Your Profile Photo")).toBeInTheDocument();
    const uploadLink = screen.getByRole("link", { name: /Upload Profile Photo/i });
    expect(uploadLink).toHaveAttribute("href", "/profile");

    // Onboarding & Global ID steps reflect real member state instead of undefined data
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();

    const whatsappLink = screen.getByRole("link", { name: /Share on WhatsApp/i });
    expect(whatsappLink.getAttribute("href")).toContain(
      encodeURIComponent("ref=KHD-USTXDAL-26-000001-H"),
    );
  });

  it("marks Upload Your Profile Photo as Done when member.photo_url is set and verification is pending", () => {
    mockMemberState.member = {
      id: "m-1",
      onboarding_completed: true,
      chapter_id: "ch-1",
      photo_url: "https://cdn.example.com/a.webp",
      dob: "1996-05-15",
      global_id: "KHD-USTXDAL-26-000001-H",
      verification_level: 0,
    };

    render(
      <MemoryRouter>
        <ProfileCompletionInterstitial />
      </MemoryRouter>,
    );

    expect(screen.getByText("Upload Your Profile Photo")).toBeInTheDocument();
    expect(screen.getAllByText("Done")).toHaveLength(2);
    expect(screen.getByRole("link", { name: /Update Profile Photo/i })).toHaveAttribute(
      "href",
      "/profile",
    );
  });

  it("does not auto-open when onboarding, chapter, photo, full dob, and verification are all complete", () => {
    mockMemberState.member = {
      id: "m-1",
      onboarding_completed: true,
      chapter_id: "ch-1",
      photo_url: "https://cdn.example.com/a.webp",
      dob: "1996-05-15",
      global_id: "KHD-USTXDAL-26-000001-H",
      verification_level: 1,
    };

    render(
      <MemoryRouter>
        <ProfileCompletionInterstitial />
      </MemoryRouter>,
    );

    expect(screen.queryByText("Strengthen Your Khadayata Identity")).not.toBeInTheDocument();
  });

  it("prompts to Add Full Date of Birth when only partial birth_year is present", () => {
    mockMemberState.member = {
      id: "m-1",
      onboarding_completed: true,
      chapter_id: "ch-1",
      photo_url: "https://cdn.example.com/a.webp",
      dob: null,
      birth_year: 1998,
      birth_month: null,
      global_id: "KHD-USTXDAL-26-000001-H",
      verification_level: 1,
    };

    render(
      <MemoryRouter>
        <ProfileCompletionInterstitial />
      </MemoryRouter>,
    );

    expect(screen.getByText("Strengthen Your Khadayata Identity")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Add Full Date of Birth/i })).toHaveAttribute("href", "/profile");
  });
});
