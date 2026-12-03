export interface MemberBirthInfo {
  dob?: string | null;
  birth_year?: number | null;
  birth_month?: number | null;
}

export interface SheetBirthInput {
  dob?: string | null;
  monthBorn?: string | null;
  yearBorn?: string | number | null;
}

export interface ParsedSheetBirthInfo {
  dob: string | null;
  birth_year: number | null;
  birth_month: number | null;
}

export interface FormattedMemberBirthDisplay {
  label: "Date of Birth" | "Birth Month & Year" | "Year of Birth";
  value: string;
  isPartial: boolean;
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function toValidDateParts(year: number, month: number, day: number): { year: number; month: number; day: number } | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function parseFullDobParts(rawDob: string | null | undefined): { year: number; month: number; day: number } | null {
  const s = (rawDob ?? "").trim().slice(0, 10);
  if (!s) return null;

  const isoMatch = s.match(ISO_DATE_RE);
  if (isoMatch) {
    return toValidDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  const usMatch = (rawDob ?? "").trim().match(US_DATE_RE);
  if (usMatch) {
    return toValidDateParts(Number(usMatch[3]), Number(usMatch[1]), Number(usMatch[2]));
  }

  return null;
}

/** Parses month names ("May", "Sep") or numbers ("5", "05") into 1..12, or null. */
export function parseMonthValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= 1 && raw <= 12 ? raw : null;
  }
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 12 ? n : null;
  }
  return MONTH_MAP[s] ?? null;
}

function parseYearValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!/^\d{4}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1900 && n <= 2100 ? n : null;
}

/**
 * Parses Google Sheet birth columns without ever fabricating a -01-01 Date of Birth.
 * Full DOB populates dob/birth_year/birth_month; partial data populates birth_year (+ birth_month) with dob: null.
 */
export function parseSheetBirthInfo(input: SheetBirthInput): ParsedSheetBirthInfo {
  const fullParts = parseFullDobParts(input.dob);
  if (fullParts) {
    const yyyy = String(fullParts.year).padStart(4, "0");
    const mm = String(fullParts.month).padStart(2, "0");
    const dd = String(fullParts.day).padStart(2, "0");
    return {
      dob: `${yyyy}-${mm}-${dd}`,
      birth_year: fullParts.year,
      birth_month: fullParts.month,
    };
  }

  const birth_year = parseYearValue(input.yearBorn);
  if (!birth_year) {
    return { dob: null, birth_year: null, birth_month: null };
  }

  const birth_month = parseMonthValue(input.monthBorn);
  return {
    dob: null,
    birth_year,
    birth_month,
  };
}

/** Returns true only when the member has a valid full Date of Birth (YYYY-MM-DD). */
export function hasFullDob(info?: MemberBirthInfo | null): boolean {
  return parseFullDobParts(info?.dob) !== null;
}

/**
 * Computes age from full DOB if present, else from (birth_year, birth_month), else from birth_year.
 * Accepts either a MemberBirthInfo object or a raw DOB string for backward compatibility.
 */
export function computeMemberAge(
  input: MemberBirthInfo | string | null | undefined,
  referenceDate: Date = new Date(),
): number | null {
  if (!input) return null;

  const info: MemberBirthInfo = typeof input === "string" ? { dob: input } : input;
  const nowYear = referenceDate.getUTCFullYear();
  const nowMonth = referenceDate.getUTCMonth() + 1;
  const nowDay = referenceDate.getUTCDate();

  const fullParts = parseFullDobParts(info.dob);
  if (fullParts) {
    let age = nowYear - fullParts.year;
    if (nowMonth < fullParts.month || (nowMonth === fullParts.month && nowDay < fullParts.day)) {
      age -= 1;
    }
    return age >= 0 && age <= 120 ? age : null;
  }

  const year = typeof info.birth_year === "number" && Number.isInteger(info.birth_year) ? info.birth_year : null;
  if (!year || year < 1900 || year > 2100) return null;

  const month = parseMonthValue(info.birth_month);
  let age = nowYear - year;
  if (month !== null && nowMonth < month) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? age : null;
}

/**
 * Formats the member's canonical birth display label and value:
 * full Date of Birth > Birth Month & Year > Year of Birth.
 */
export function formatMemberBirthDisplay(
  info?: MemberBirthInfo | null,
): FormattedMemberBirthDisplay | null {
  if (!info) return null;

  const fullParts = parseFullDobParts(info.dob);
  if (fullParts) {
    const monthName = MONTH_NAMES[fullParts.month - 1];
    return {
      label: "Date of Birth",
      value: `${fullParts.day} ${monthName} ${fullParts.year}`,
      isPartial: false,
    };
  }

  const year = typeof info.birth_year === "number" && Number.isInteger(info.birth_year) ? info.birth_year : null;
  if (!year || year < 1900 || year > 2100) return null;

  const month = parseMonthValue(info.birth_month);
  if (month !== null) {
    return {
      label: "Birth Month & Year",
      value: `${MONTH_NAMES[month - 1]} ${year}`,
      isPartial: true,
    };
  }

  return {
    label: "Year of Birth",
    value: String(year),
    isPartial: true,
  };
}
