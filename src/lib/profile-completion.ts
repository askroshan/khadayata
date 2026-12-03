import { hasFullDob } from "@/lib/member-dob";

export interface MemberCompletionSnapshot {
  first_name?: string | null;
  last_name?: string | null;
  gender?: string | null;
  dob?: string | null;
  birth_year?: number | null;
  birth_month?: number | null;
  chapter_id?: string | null;
  birth_place?: string | null;
  photo_url?: string | null;
  onboarding_completed?: boolean | null;
  global_id?: string | null;
  verification_level?: number | null;
}

export interface InterstitialRequirements {
  needsOnboardingOrChapter: boolean;
  needsPhoto: boolean;
  needsDob: boolean;
  needsProfile: boolean;
  needsGlobalId: boolean;
}

export interface ProfileCompletenessInput {
  member?: MemberCompletionSnapshot | null;
  currentCountryId?: string | null;
  currentCityId?: string | null;
  hasSocialHandle: boolean;
  educationCount: number;
  employmentCount: number;
  skillsCount: number;
  languagesCount: number;
}

export interface ProfileCompletenessResult {
  percentage: number;
  missingPhoto: boolean;
  completedCount: number;
  totalCount: number;
}

/** Returns true when a member has a non-empty avatar photo URL. */
export function hasMemberPhoto(member?: Pick<MemberCompletionSnapshot, "photo_url"> | null): boolean {
  return Boolean(typeof member?.photo_url === "string" && member.photo_url.trim().length > 0);
}

/** Evaluates checklist completion states shown in the daily community check-in interstitial. */
export function getInterstitialRequirements(
  member?: MemberCompletionSnapshot | null,
): InterstitialRequirements {
  const needsOnboardingOrChapter = !member?.onboarding_completed || !member?.chapter_id;
  const needsPhoto = !hasMemberPhoto(member);
  const needsDob = !hasFullDob(member);
  const needsProfile = needsOnboardingOrChapter || needsPhoto || needsDob;
  const needsGlobalId = !member?.global_id || (member?.verification_level ?? 0) < 1;

  return {
    needsOnboardingOrChapter,
    needsPhoto,
    needsDob,
    needsProfile,
    needsGlobalId,
  };
}

/** Computes profile completeness across 14 required fields, including profile photo and full DOB. */
export function calculateProfileCompleteness(
  input: ProfileCompletenessInput,
): ProfileCompletenessResult {
  const m = input.member;
  const hasPhoto = hasMemberPhoto(m);
  const fields = [
    Boolean(m?.first_name),
    Boolean(m?.last_name),
    Boolean(m?.gender),
    hasFullDob(m),
    Boolean(m?.chapter_id),
    Boolean(m?.birth_place),
    hasPhoto,
    Boolean(input.currentCountryId),
    Boolean(input.currentCityId),
    input.hasSocialHandle,
    input.educationCount > 0,
    input.employmentCount > 0,
    input.skillsCount > 0,
    input.languagesCount > 0,
  ];
  const completedCount = fields.filter(Boolean).length;
  const totalCount = fields.length;

  return {
    percentage: Math.round((completedCount / totalCount) * 100),
    missingPhoto: !hasPhoto,
    completedCount,
    totalCount,
  };
}
