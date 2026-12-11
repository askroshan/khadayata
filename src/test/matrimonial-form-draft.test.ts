import { describe, expect, it } from "vitest";
import type { MatrimonialProfile } from "@/components/matrimonial/constants";
import {
  choicesIncludingSelected,
  matrimonialFormDraft,
  optionsIncludingCurrent,
  preserveStructuredValue,
} from "@/lib/matrimonial-form-draft";

function profile(overrides: Partial<MatrimonialProfile> = {}): MatrimonialProfile {
  return {
    id: "profile-1",
    member_id: "member-1",
    about: null,
    height_cm: null,
    weight_kg: null,
    complexion: null,
    blood_group: null,
    diet: null,
    marital_status: null,
    manglik: null,
    gotra: null,
    nakshatra: null,
    rashi: null,
    native_place: null,
    family_type: null,
    family_status: null,
    father_occupation: null,
    mother_occupation: null,
    siblings: null,
    hobbies: null,
    preferences: {},
    verified: false,
    visibility: "members",
    created_at: "2026-01-01T00:00:00Z",
    glasses: null,
    driving: null,
    citizenship: null,
    current_city: null,
    current_state: null,
    education_level: null,
    education_field: null,
    father_name: null,
    mother_name: null,
    parents_marital_status: null,
    position_title: null,
    business_name: null,
    visa_type: null,
    income: null,
    income_currency: null,
    linkedin_url: null,
    contact_number: null,
    parent_contact: null,
    ekda: null,
    kuldevi: null,
    country: null,
    ...overrides,
  };
}

describe("matrimonial form draft", () => {
  it("uses create defaults only when there is no profile yet", () => {
    expect(matrimonialFormDraft(null)).toMatchObject({
      diet: "Vegetarian",
      maritalStatus: "Never Married",
      parentsMaritalStatus: "Married",
      incomeCurrency: "INR",
      khadayataVaishnav: "Yes",
      minAge: "21",
      maxAge: "35",
      minHeight: "150",
      maxHeight: "185",
      about: "",
      hobbies: [],
      citizenships: [],
    });
    expect(matrimonialFormDraft(undefined).diet).toBe("Vegetarian");
  });

  it("pre-populates every saved profile field, including values outside the option lists", () => {
    expect(matrimonialFormDraft(profile({
      about: "  Engineer  ",
      height_cm: 173,
      weight_kg: 0,
      complexion: "Wheatish",
      blood_group: "B+",
      diet: "Veg",
      marital_status: "Unmarried",
      glasses: "Normal",
      driving: "4 Wheeler",
      hobbies: ["Reading", "Chess", ""],
      contact_number: "+1 510 555 0100",
      whatsapp_number: "+1 510 555 0101",
      contact_email: "Owner@Example.com",
      current_city: "Fremont",
      current_state: "California",
      citizenship: "USA, Canada",
      country: "USA",
      birth_country: "India",
      visa_type: "Citizen",
      first_language: "Gujarati",
      languages_spoken: ["Gujarati", "English"],
      smoking_habits: "No",
      drinking_habits: "No",
      health_disclosure: "None",
      education_level: "Masters",
      education_field: "Computer Science",
      position_title: "Engineer",
      business_name: "Tech Co",
      employment_type: "Private",
      income: 120000,
      income_currency: "USD",
      linkedin_url: "",
      video_url: "https://video.example/profile",
      manglik: "No",
      gotra: "Kashyap",
      nakshatra: "Rohini",
      rashi: "Mesh",
      native_place: "Vadodara",
      ekda: "Umreth",
      kuldevi: "Hinglaj",
      family_type: "Nuclear Family",
      family_status: "Middle Class",
      father_name: "Rameshbhai",
      father_occupation: "Business",
      mother_name: "Sumitraben",
      mother_occupation: "Homemaker",
      parents_marital_status: "Married",
      siblings: "1 brother",
      brothers_count: 0,
      sisters_count: 1,
      parent_contact: "+91 98765 43210",
      is_khadayata_vaishnav: false,
      member: {
        id: "member-1",
        first_name: "Sagar",
        last_name: "Shah",
        gender: "Male",
        dob: null,
        photo_url: null,
        chapters: null,
        social_links: { linkedin: "https://linkedin.com/in/sagar" },
      },
      preferences: {
        min_age: 26,
        max_age: 32,
        age_min: 24,
        age_max: 30,
        age_range: "26-32",
        min_height: 160,
        max_height: 180,
        preferred_diet: "Jain Vegetarian",
        preferred_marital_status: "Never Married",
        preferred_manglik: "Doesn't Matter",
        preferred_education: "PhD",
        education: ["Masters", ""],
        preferred_occupation: "Engineer",
        gender: "Female",
        citizenship: ["USA", "India"],
        location: ["California", "Gujarat"],
        other_aspects: "Family oriented",
      },
    }))).toEqual({
      about: "Engineer",
      heightCm: "173",
      weightKg: "0",
      complexion: "Wheatish",
      bloodGroup: "B+",
      diet: "Veg",
      maritalStatus: "Unmarried",
      glasses: "Normal",
      driving: "4 Wheeler",
      hobbies: ["Reading", "Chess"],
      contactNumber: "+1 510 555 0100",
      whatsappNumber: "+1 510 555 0101",
      contactEmail: "Owner@Example.com",
      currentCity: "Fremont",
      currentState: "California",
      citizenships: ["USA", "Canada"],
      country: "USA",
      birthCountry: "India",
      visaType: "Citizen",
      firstLanguage: "Gujarati",
      languagesSpoken: "Gujarati, English",
      smokingHabits: "No",
      drinkingHabits: "No",
      healthDisclosure: "None",
      educationLevel: "Masters",
      educationField: "Computer Science",
      positionTitle: "Engineer",
      businessName: "Tech Co",
      employmentType: "Private",
      income: "120000",
      incomeCurrency: "USD",
      linkedinUrl: "https://linkedin.com/in/sagar",
      videoUrl: "https://video.example/profile",
      manglik: "No",
      gotra: "Kashyap",
      nakshatra: "Rohini",
      rashi: "Mesh",
      nativePlace: "Vadodara",
      ekda: "Umreth",
      kuldevi: "Hinglaj",
      familyType: "Nuclear Family",
      familyStatus: "Middle Class",
      fatherName: "Rameshbhai",
      fatherOccupation: "Business",
      motherName: "Sumitraben",
      motherOccupation: "Homemaker",
      parentsMaritalStatus: "Married",
      siblings: "1 brother",
      brothersCount: "0",
      sistersCount: "1",
      parentContact: "+91 98765 43210",
      khadayataVaishnav: "No",
      minAge: "26",
      maxAge: "32",
      ageRange: "26-32",
      minHeight: "160",
      maxHeight: "180",
      prefDiet: "Jain Vegetarian",
      prefMarital: "Never Married",
      prefManglik: "Doesn't Matter",
      prefEducation: "PhD",
      prefOccupation: "Engineer",
      prefGender: "Female",
      prefCitizenship: "USA, India",
      prefLocation: "California, Gujarat",
      partnerOtherAspects: "Family oriented",
    });
  });

  it("reads imported age, education, language, and partner text when the numeric keys are absent", () => {
    const draft = matrimonialFormDraft(profile({
      languages_spoken: "Hindi",
      linkedin_url: "https://linkedin.com/in/own",
      is_khadayata_vaishnav: true,
      income_currency: null,
      preferences: {
        age_range: "24-28",
        age_min: 24,
        education: ["Masters"],
        citizenship: "India",
        location: "Ahmedabad",
      },
      partner_preferences_summary: "Kind",
    }));
    expect(draft.minAge).toBe("24");
    expect(draft.maxAge).toBe("28");
    expect(draft.ageRange).toBe("24-28");
    expect(draft.prefEducation).toBe("Masters");
    expect(draft.prefCitizenship).toBe("India");
    expect(draft.prefLocation).toBe("Ahmedabad");
    expect(draft.partnerOtherAspects).toBe("Kind");
    expect(draft.languagesSpoken).toBe("Hindi");
    expect(draft.linkedinUrl).toBe("https://linkedin.com/in/own");
    expect(draft.khadayataVaishnav).toBe("Yes");
    expect(draft.incomeCurrency).toBe("INR");
    expect(draft.minHeight).toBe("");
    expect(draft.diet).toBe("");
  });

  it("keeps a written age range when it is not a number span", () => {
    const draft = matrimonialFormDraft(profile({
      preferences: { age_range: "Upto 2 years older or 4 years younger" },
    }));
    expect(draft.minAge).toBe("");
    expect(draft.maxAge).toBe("");
    expect(draft.ageRange).toBe("Upto 2 years older or 4 years younger");
    const rangeOnly = matrimonialFormDraft(profile({
      preferences: { age_range: "30-36" },
      member: {
        id: "member-1",
        first_name: "A",
        last_name: "B",
        gender: null,
        dob: null,
        photo_url: null,
        chapters: null,
      },
    }));
    expect(rangeOnly.minAge).toBe("30");
    expect(rangeOnly.maxAge).toBe("36");
    expect(rangeOnly.linkedinUrl).toBe("");
    expect(matrimonialFormDraft(profile({ preferences: undefined as never })).minAge).toBe("");
  });

  it("keeps an imported list when the field text is unchanged and saves new text when it changed", () => {
    expect(preserveStructuredValue("  ", null)).toBeNull();
    expect(preserveStructuredValue("", ["USA"])).toEqual(["USA"]);
    expect(preserveStructuredValue("USA, India", ["USA", "India"])).toEqual(["USA", "India"]);
    expect(preserveStructuredValue("Canada", ["USA", "India"])).toBe("Canada");
  });

  it("adds the saved choice to a select list and keeps hobbies that are not presets", () => {
    expect(optionsIncludingCurrent(["Vegetarian", "Jain Vegetarian"], "")).toEqual(["Vegetarian", "Jain Vegetarian"]);
    expect(optionsIncludingCurrent(["Vegetarian"], "Vegetarian")).toEqual(["Vegetarian"]);
    expect(optionsIncludingCurrent(["Vegetarian"], " Veg ")).toEqual(["Veg", "Vegetarian"]);
    expect(choicesIncludingSelected(["Reading"], ["Reading", "Chess", " "])).toEqual(["Reading", "Chess"]);
  });
});
