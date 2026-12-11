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

  it("pre-populates every matrimonial field when editing an existing profile", async () => {
    const user = userEvent.setup();
    const filled = makeImportedProfile();
    filled.about = "Engineer";
    filled.height_cm = 173;
    filled.weight_kg = 70;
    filled.complexion = "Wheatish";
    filled.blood_group = "B+";
    filled.diet = "Veg";
    filled.marital_status = "Unmarried";
    filled.glasses = "Normal";
    filled.driving = "4 Wheeler";
    filled.hobbies = ["Reading", "Chess"];
    filled.contact_number = "+1 510 555 0100";
    filled.whatsapp_number = "+1 510 555 0101";
    filled.contact_email = "owner@example.com";
    filled.current_city = "Fremont";
    filled.current_state = "California";
    filled.citizenship = "USA, Canada";
    filled.country = "USA";
    filled.birth_country = "India";
    filled.visa_type = "Citizen";
    filled.first_language = "Gujarati";
    filled.languages_spoken = ["Gujarati", "English"];
    filled.smoking_habits = "No";
    filled.drinking_habits = "No";
    filled.health_disclosure = "None";
    filled.video_url = "https://video.example/profile";
    filled.is_khadayata_vaishnav = false;
    filled.education_level = "Masters";
    filled.education_field = "Computer Science";
    filled.position_title = "Engineer";
    filled.business_name = "Tech Co";
    filled.employment_type = "Private";
    filled.income = 120000;
    filled.income_currency = "USD";
    filled.linkedin_url = "https://linkedin.com/in/sagar";
    filled.manglik = "No";
    filled.gotra = "Kashyap";
    filled.nakshatra = "Rohini";
    filled.rashi = "Mesh";
    filled.native_place = "Vadodara";
    filled.ekda = "Umreth";
    filled.kuldevi = "Hinglaj";
    filled.family_type = "Nuclear Family";
    filled.family_status = "Middle Class";
    filled.father_name = "Rameshbhai";
    filled.father_occupation = "Business";
    filled.mother_name = "Sumitraben";
    filled.mother_occupation = "Homemaker";
    filled.parents_marital_status = "Married";
    filled.siblings = "1 brother";
    filled.brothers_count = 0;
    filled.sisters_count = 1;
    filled.parent_contact = "+91 98765 43210";
    filled.preferences = {
      min_age: 26,
      max_age: 32,
      age_range: "26-32",
      min_height: 160,
      max_height: 180,
      preferred_diet: "Jain Vegetarian",
      preferred_marital_status: "Never Married",
      preferred_manglik: "Doesn't Matter",
      preferred_education: "PhD",
      preferred_occupation: "Engineer",
      gender: "Female",
      citizenship: ["USA", "India"],
      location: ["California"],
      other_aspects: "Family oriented",
    };

    renderApp(<ProfileForm initial={filled} memberId="m-dual-1" onSuccess={vi.fn()} />);

    const expectField = (label: string, value: string | number) => {
      const field = screen.getByLabelText(label);
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        expect(field).toHaveValue(value);
      } else {
        expect(field).toHaveTextContent(String(value));
      }
    };

    expectField("About Me / Bio", "Engineer");
    expectField("Height (cm)", 173);
    expectField("Weight (kg)", 70);
    expectField("Complexion", "Wheatish");
    expectField("Blood Group", "B+");
    expectField("Diet", "Veg");
    expectField("Marital Status", "Unmarried");
    expectField("Glasses", "Normal");
    expectField("Driving", "4 Wheeler");
    expectField("Contact Number", "+1 510 555 0100");
    expectField("WhatsApp Number", "+1 510 555 0101");
    expectField("Contact Email", "owner@example.com");
    expectField("Current City", "Fremont");
    expectField("Current State", "California");
    expectField("Country", "USA");
    expectField("Birth Country", "India");
    expectField("First Language", "Gujarati");
    expectField("Languages Spoken", "Gujarati, English");
    expectField("Smoking Habits", "No");
    expectField("Drinking Habits", "No");
    expectField("Health Disclosure", "None");
    expectField("Video URL", "https://video.example/profile");
    expectField("Khadayata Vaishnav", "No");
    expect(screen.getByRole("button", { name: "USA" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Canada" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Reading" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Chess" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Education & Career" }));
    expectField("Education Level", "Masters");
    expectField("Field of Study", "Computer Science");
    expectField("Position / Job Title", "Engineer");
    expectField("Company / Business", "Tech Co");
    expectField("Annual Income", 120000);
    expectField("Income currency", "USD");
    expectField("Employment Type", "Private");
    expectField("Visa Type", "Citizen");
    expectField("LinkedIn URL", "https://linkedin.com/in/sagar");

    await user.click(screen.getByRole("button", { name: /Kundali/i }));
    expectField("Manglik", "No");
    expectField("Gotra", "Kashyap");
    expectField("Rashi (Moon Sign)", "Mesh");
    expectField("Nakshatra (Birth Star)", "Rohini");
    expectField("Native Place", "Vadodara");
    expectField("Ekda", "Umreth");
    expectField("Kuldevi", "Hinglaj");

    await user.click(screen.getByRole("button", { name: "Family" }));
    expectField("Family Type", "Nuclear Family");
    expectField("Family Status", "Middle Class");
    expectField("Father's Name", "Rameshbhai");
    expectField("Father's Profession", "Business");
    expectField("Mother's Name", "Sumitraben");
    expectField("Mother's Profession", "Homemaker");
    expectField("Parents' Marital Status", "Married");
    expectField("Siblings", "1 brother");
    expectField("Brothers", 0);
    expectField("Sisters", 1);
    expectField("Parent's Contact Number", "+91 98765 43210");

    await user.click(screen.getByRole("button", { name: "Partner Preferences" }));
    expectField("Min Age", 26);
    expectField("Max Age", 32);
    expectField("Age range", "26-32");
    expectField("Min Height (cm)", 160);
    expectField("Max Height (cm)", 180);
    expectField("Diet Preference", "Jain Vegetarian");
    expectField("Preferred Marital Status", "Never Married");
    expectField("Manglik Preference", "Doesn't Matter");
    expectField("Preferred Education", "PhD");
    expectField("Occupation", "Engineer");
    expectField("Preferred Gender", "Female");
    expectField("Preferred Citizenship", "USA, India");
    expectField("Preferred Location", "California");
    expectField("Other Partner Preferences / Notes", "Family oriented");
  });
});
