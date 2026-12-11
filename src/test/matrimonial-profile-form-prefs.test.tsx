import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "@/test/helpers/render-app";
import { PROFILE_FORM_PARTNER_STEP, ProfileForm } from "@/components/matrimonial/ProfileForm";
import type { MatrimonialProfile } from "@/components/matrimonial/constants";

const updateEqMock = vi.fn().mockResolvedValue({ error: null });
const updateMock = vi.fn(() => ({ eq: updateEqMock }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    },
    from: vi.fn(() => ({
      update: updateMock,
      insert: vi.fn().mockResolvedValue({ error: null }),
    })),
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn().mockResolvedValue({ error: null }),
        getPublicUrl: vi.fn(() => ({ data: { publicUrl: "https://example.com/a.jpg" } })),
      })),
    },
  },
}));

function makeImportedProfile(): MatrimonialProfile {
  return {
    id: "mp-dual-1",
    member_id: "m-dual-1",
    about: "Software engineer",
    height_cm: 173,
    weight_kg: 86,
    complexion: null,
    blood_group: null,
    diet: "Vegetarian",
    marital_status: "Never Married",
    manglik: null,
    gotra: null,
    nakshatra: null,
    rashi: null,
    native_place: "Vadodara",
    family_type: null,
    family_status: null,
    father_occupation: null,
    mother_occupation: null,
    siblings: null,
    hobbies: null,
    preferences: {
      gender: "Female",
      age_range: "Upto 2 years older or 4 years younger than Candidate",
      age_min: 24,
      age_max: 30,
      citizenship: ["Foreign Citizen", "India"],
      education: ["PhD", "Masters"],
      other_aspects: "Honest, family oriented",
    },
    partner_preferences_summary: "Honest, family oriented",
    verified: true,
    visibility: "members",
    created_at: new Date().toISOString(),
    glasses: "Normal",
    driving: "4 Wheeler",
    citizenship: "USA, Canada",
    current_city: "Fremont, CA",
    current_state: "California",
    education_level: "Masters",
    education_field: null,
    father_name: null,
    mother_name: null,
    parents_marital_status: "Married",
    position_title: "Engineer",
    business_name: "Tech Co",
    visa_type: "Citizen",
    income: null,
    income_currency: "USD",
    linkedin_url: null,
    contact_number: null,
    parent_contact: null,
    ekda: "Umreth",
    kuldevi: null,
    country: "USA",
    member: {
      id: "m-dual-1",
      first_name: "Sagar",
      last_name: "Shah",
      gender: "Male",
      dob: null,
      birth_year: 1996,
      photo_url: null,
      chapters: { name: "Global" },
    },
  };
}

describe("ProfileForm dual citizenship & imported preferences preservation", () => {
  beforeEach(() => {
    updateMock.mockClear();
    updateEqMock.mockClear();
  });

  it("renders multi-select dual citizenship chips and preserves imported preferences keys on save", async () => {
    const user = userEvent.setup();
    renderApp(
      <ProfileForm
        initial={makeImportedProfile()}
        memberId="m-dual-1"
        onSuccess={vi.fn()}
      />,
    );

    const usaChip = screen.getByRole("button", { name: "USA" });
    const canadaChip = screen.getByRole("button", { name: "Canada" });
    const indiaChip = screen.getByRole("button", { name: "India" });

    expect(usaChip).toHaveAttribute("aria-pressed", "true");
    expect(canadaChip).toHaveAttribute("aria-pressed", "true");
    expect(indiaChip).toHaveAttribute("aria-pressed", "false");

    // Toggle India as well to test multiple/dual citizenship selection
    await user.click(indiaChip);
    expect(indiaChip).toHaveAttribute("aria-pressed", "true");

    // Navigate to final step and save
    await user.click(screen.getByRole("button", { name: /Partner Preferences/i }));
    await user.click(screen.getByRole("button", { name: /Update Profile/i }));

    expect(updateMock).toHaveBeenCalledTimes(1);
    const savedPayload = updateMock.mock.calls[0][0] as Record<string, unknown>;
    expect(savedPayload.citizenship).toBe("USA, Canada, India");

    const savedPrefs = savedPayload.preferences as Record<string, unknown>;
    expect(savedPrefs.gender).toBe("Female");
    expect(savedPrefs.age_range).toBe("Upto 2 years older or 4 years younger than Candidate");
    expect(savedPrefs.citizenship).toEqual(["Foreign Citizen", "India"]);
    expect(savedPrefs.education).toEqual(["PhD", "Masters"]);
    expect(savedPrefs.other_aspects).toBe("Honest, family oriented");
    expect(savedPrefs.min_age).toBe(24);
    expect(savedPrefs.max_age).toBe(30);
  });

  it("opens an imported profile on partner preferences and saves that step", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    renderApp(
      <ProfileForm
        initial={makeImportedProfile()}
        initialStep={PROFILE_FORM_PARTNER_STEP}
        memberId="m-dual-1"
        onSuccess={onSuccess}
      />,
    );

    expect(screen.getByLabelText("Min Age")).toHaveValue(24);
    expect(screen.getByLabelText("Max Age")).toHaveValue(30);
    expect(screen.getByLabelText("Other Partner Preferences / Notes")).toHaveValue("Honest, family oriented");
    expect(screen.queryByLabelText("About Me / Bio")).toBeNull();

    await user.clear(screen.getByLabelText("Min Age"));
    await user.type(screen.getByLabelText("Min Age"), "26");
    await user.click(screen.getByRole("button", { name: "Update Profile" }));

    expect(updateEqMock).toHaveBeenCalledWith("id", "mp-dual-1");
    const savedPayload = updateMock.mock.calls[0][0] as { preferences: Record<string, unknown> };
    expect(savedPayload.preferences.min_age).toBe(26);
    expect(savedPayload.preferences.age_range).toBe("Upto 2 years older or 4 years younger than Candidate");
    expect(savedPayload.preferences.education).toEqual(["PhD", "Masters"]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});
