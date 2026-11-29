import { computeAge } from "@/components/matrimonial/constants";
import { isE2ETestMember, isPlaceholderMemberName } from "@/lib/test-members";

export interface HomeMatrimonialRow {
  id: string;
  created_at: string;
  current_city: string | null;
  current_state: string | null;
  country: string | null;
  visa_type: string | null;
  photos: string[] | null;
  member: {
    first_name: string | null;
    last_name: string | null;
    gender: string | null;
    dob: string | null;
    photo_url: string | null;
  } | null;
}

export interface HomeMatrimonialCardItem {
  id: string;
  name: string;
  initials: string;
  age: number | null;
  location: string;
  visaStatus: string | null;
  photoUrl: string | null;
  createdAt: string;
}

export interface CategorizedMatrimonialBlocks {
  indianBoys: HomeMatrimonialCardItem[];
  indianGirls: HomeMatrimonialCardItem[];
  nriBoys: HomeMatrimonialCardItem[];
  nriGirls: HomeMatrimonialCardItem[];
}

export function isIndiaMatrimonialProfile(profile: Pick<HomeMatrimonialRow, "country">): boolean {
  const c = (profile.country ?? "").trim().toLowerCase();
  if (!c) return true;
  return c === "india" || c === "in";
}

export function parseSheetTimestamp(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, mo, d, y, hh = "0", mm = "0", ss = "0"] = m;
    const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

export function formatProfileLocation(
  profile: Pick<HomeMatrimonialRow, "current_city" | "current_state" | "country">,
): string {
  const parts = [profile.current_city, profile.current_state, profile.country]
    .map((p) => (p ?? "").trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Location not specified";
}

export function categorizeLatestMatrimonialProfiles(
  rows: HomeMatrimonialRow[],
  limitPerBlock: number = 4,
): CategorizedMatrimonialBlocks {
  const sorted = [...rows].sort(
    (a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""),
  );

  const result: CategorizedMatrimonialBlocks = {
    indianBoys: [],
    indianGirls: [],
    nriBoys: [],
    nriGirls: [],
  };

  const seenIds = new Set<string>();
  for (const row of sorted) {
    if (!row.member || seenIds.has(row.id)) continue;
    if (isPlaceholderMemberName(row.member) || isE2ETestMember(row.member)) continue;
    seenIds.add(row.id);
    const gender = (row.member.gender ?? "").trim().toLowerCase();
    if (gender !== "male" && gender !== "female") continue;

    const isIndia = isIndiaMatrimonialProfile(row);
    const firstName = (row.member.first_name ?? "").trim();
    const lastName = (row.member.last_name ?? "").trim();
    const name = `${firstName} ${lastName}`.trim() || "Member";
    const initials = `${firstName[0] ?? ""}${lastName[0] ?? ""}`.toUpperCase() || "M";
    const photoUrl = (row.photos && row.photos[0]) || row.member.photo_url || null;

    const item: HomeMatrimonialCardItem = {
      id: row.id,
      name,
      initials,
      age: computeAge(row.member.dob),
      location: formatProfileLocation(row),
      visaStatus: isIndia ? null : (row.visa_type?.trim() || null),
      photoUrl,
      createdAt: row.created_at,
    };

    if (isIndia && gender === "male" && result.indianBoys.length < limitPerBlock) {
      result.indianBoys.push(item);
    } else if (isIndia && gender === "female" && result.indianGirls.length < limitPerBlock) {
      result.indianGirls.push(item);
    } else if (!isIndia && gender === "male" && result.nriBoys.length < limitPerBlock) {
      result.nriBoys.push(item);
    } else if (!isIndia && gender === "female" && result.nriGirls.length < limitPerBlock) {
      result.nriGirls.push(item);
    }
  }

  return result;
}
