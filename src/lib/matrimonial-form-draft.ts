import type { MatrimonialProfile } from "@/components/matrimonial/constants";
import { parseCitizenships } from "@/lib/citizenship";

export interface MatrimonialFormDraft {
  about: string;
  heightCm: string;
  weightKg: string;
  complexion: string;
  bloodGroup: string;
  diet: string;
  maritalStatus: string;
  glasses: string;
  driving: string;
  hobbies: string[];
  contactNumber: string;
  whatsappNumber: string;
  contactEmail: string;
  currentCity: string;
  currentState: string;
  citizenships: string[];
  country: string;
  birthCountry: string;
  visaType: string;
  firstLanguage: string;
  languagesSpoken: string;
  smokingHabits: string;
  drinkingHabits: string;
  healthDisclosure: string;
  educationLevel: string;
  educationField: string;
  positionTitle: string;
  businessName: string;
  employmentType: string;
  income: string;
  incomeCurrency: string;
  linkedinUrl: string;
  videoUrl: string;
  manglik: string;
  gotra: string;
  nakshatra: string;
  rashi: string;
  nativePlace: string;
  ekda: string;
  kuldevi: string;
  familyType: string;
  familyStatus: string;
  fatherName: string;
  fatherOccupation: string;
  motherName: string;
  motherOccupation: string;
  parentsMaritalStatus: string;
  siblings: string;
  brothersCount: string;
  sistersCount: string;
  parentContact: string;
  khadayataVaishnav: string;
  minAge: string;
  maxAge: string;
  ageRange: string;
  minHeight: string;
  maxHeight: string;
  prefDiet: string;
  prefMarital: string;
  prefManglik: string;
  prefEducation: string;
  prefOccupation: string;
  prefGender: string;
  prefCitizenship: string;
  prefLocation: string;
  partnerOtherAspects: string;
}

const CREATE_DRAFT: MatrimonialFormDraft = {
  about: "",
  heightCm: "",
  weightKg: "",
  complexion: "",
  bloodGroup: "",
  diet: "Vegetarian",
  maritalStatus: "Never Married",
  glasses: "",
  driving: "",
  hobbies: [],
  contactNumber: "",
  whatsappNumber: "",
  contactEmail: "",
  currentCity: "",
  currentState: "",
  citizenships: [],
  country: "",
  birthCountry: "",
  visaType: "",
  firstLanguage: "",
  languagesSpoken: "",
  smokingHabits: "",
  drinkingHabits: "",
  healthDisclosure: "",
  educationLevel: "",
  educationField: "",
  positionTitle: "",
  businessName: "",
  employmentType: "",
  income: "",
  incomeCurrency: "INR",
  linkedinUrl: "",
  videoUrl: "",
  manglik: "",
  gotra: "",
  nakshatra: "",
  rashi: "",
  nativePlace: "",
  ekda: "",
  kuldevi: "",
  familyType: "",
  familyStatus: "",
  fatherName: "",
  fatherOccupation: "",
  motherName: "",
  motherOccupation: "",
  parentsMaritalStatus: "Married",
  siblings: "",
  brothersCount: "",
  sistersCount: "",
  parentContact: "",
  khadayataVaishnav: "Yes",
  minAge: "21",
  maxAge: "35",
  ageRange: "",
  minHeight: "150",
  maxHeight: "185",
  prefDiet: "",
  prefMarital: "",
  prefManglik: "",
  prefEducation: "",
  prefOccupation: "",
  prefGender: "",
  prefCitizenship: "",
  prefLocation: "",
  partnerOtherAspects: "",
};

function asText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((item) => asText(item)).filter((item) => item !== "").join(", ");
  return String(value).trim();
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = asText(value);
    if (text !== "") return text;
  }
  return "";
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asText(item)).filter((item) => item !== "");
}

function numberText(value: number | null | undefined): string {
  if (value == null) return "";
  return String(value);
}

function ageBounds(range: string): { min: string; max: string } | null {
  const match = range.match(/^(\d+)\s*[-–]\s*(\d+)/);
  if (!match) return null;
  return { min: match[1], max: match[2] };
}

function vaishnavText(value: boolean | null | undefined): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return "";
}

/** Keep an imported array when the field still shows that same text. */
export function preserveStructuredValue(edited: string, original: unknown): unknown {
  const text = edited.trim();
  if (text === "") return original ?? null;
  if (text === asText(original)) return original;
  return text;
}

/** Saved values stay visible even when they are not in a fixed option list. */
export function optionsIncludingCurrent(options: readonly string[], current: string): string[] {
  const trimmed = current.trim();
  if (trimmed === "" || options.includes(trimmed)) return [...options];
  return [trimmed, ...options];
}

export function choicesIncludingSelected(options: readonly string[], selected: readonly string[]): string[] {
  const extras = selected.map((item) => item.trim()).filter((item) => item !== "" && !options.includes(item));
  return [...options, ...extras];
}

/**
 * Every editable matrimonial field, filled from the saved profile.
 * A brand-new profile gets the create defaults. An existing profile keeps blanks blank.
 */
export function matrimonialFormDraft(profile: MatrimonialProfile | null | undefined): MatrimonialFormDraft {
  if (!profile) return CREATE_DRAFT;
  const prefs = (profile.preferences ?? {}) as Record<string, unknown>;
  const ageRange = asText(prefs.age_range);
  const span = ageBounds(ageRange);
  return {
    about: asText(profile.about),
    heightCm: numberText(profile.height_cm),
    weightKg: numberText(profile.weight_kg),
    complexion: asText(profile.complexion),
    bloodGroup: asText(profile.blood_group),
    diet: asText(profile.diet),
    maritalStatus: asText(profile.marital_status),
    glasses: asText(profile.glasses),
    driving: asText(profile.driving),
    hobbies: textList(profile.hobbies),
    contactNumber: asText(profile.contact_number),
    whatsappNumber: asText(profile.whatsapp_number),
    contactEmail: asText(profile.contact_email),
    currentCity: asText(profile.current_city),
    currentState: asText(profile.current_state),
    citizenships: parseCitizenships(profile.citizenship),
    country: asText(profile.country),
    birthCountry: asText(profile.birth_country),
    visaType: asText(profile.visa_type),
    firstLanguage: asText(profile.first_language),
    languagesSpoken: asText(profile.languages_spoken),
    smokingHabits: asText(profile.smoking_habits),
    drinkingHabits: asText(profile.drinking_habits),
    healthDisclosure: asText(profile.health_disclosure),
    educationLevel: asText(profile.education_level),
    educationField: asText(profile.education_field),
    positionTitle: asText(profile.position_title),
    businessName: asText(profile.business_name),
    employmentType: asText(profile.employment_type),
    income: numberText(profile.income),
    incomeCurrency: asText(profile.income_currency) || "INR",
    linkedinUrl: asText(profile.linkedin_url) || asText(profile.member?.social_links?.linkedin),
    videoUrl: asText(profile.video_url),
    manglik: asText(profile.manglik),
    gotra: asText(profile.gotra),
    nakshatra: asText(profile.nakshatra),
    rashi: asText(profile.rashi),
    nativePlace: asText(profile.native_place),
    ekda: asText(profile.ekda),
    kuldevi: asText(profile.kuldevi),
    familyType: asText(profile.family_type),
    familyStatus: asText(profile.family_status),
    fatherName: asText(profile.father_name),
    fatherOccupation: asText(profile.father_occupation),
    motherName: asText(profile.mother_name),
    motherOccupation: asText(profile.mother_occupation),
    parentsMaritalStatus: asText(profile.parents_marital_status),
    siblings: asText(profile.siblings),
    brothersCount: numberText(profile.brothers_count),
    sistersCount: numberText(profile.sisters_count),
    parentContact: asText(profile.parent_contact),
    khadayataVaishnav: vaishnavText(profile.is_khadayata_vaishnav),
    minAge: firstText(prefs.min_age, prefs.age_min) || span?.min || "",
    maxAge: firstText(prefs.max_age, prefs.age_max) || span?.max || "",
    ageRange,
    minHeight: firstText(prefs.min_height),
    maxHeight: firstText(prefs.max_height),
    prefDiet: asText(prefs.preferred_diet),
    prefMarital: asText(prefs.preferred_marital_status),
    prefManglik: asText(prefs.preferred_manglik),
    prefEducation: firstText(prefs.preferred_education, prefs.education),
    prefOccupation: asText(prefs.preferred_occupation),
    prefGender: asText(prefs.gender),
    prefCitizenship: firstText(prefs.preferred_citizenship, prefs.citizenship),
    prefLocation: asText(prefs.location),
    partnerOtherAspects: firstText(prefs.other_aspects, profile.partner_preferences_summary),
  };
}
