import { describe, it, expect } from "vitest";
import {
  parseSheetBirthInfo,
  formatMemberBirthDisplay,
  computeMemberAge,
  hasFullDob,
} from "@/lib/member-dob";

describe("member-dob single source of truth helpers", () => {
  it("parses full Google Sheet DOB into dob, birth_year, and birth_month", () => {
    expect(parseSheetBirthInfo({ dob: "05/12/1996", monthBorn: "", yearBorn: "1996" })).toEqual({
      dob: "1996-05-12",
      birth_year: 1996,
      birth_month: 5,
    });
    expect(parseSheetBirthInfo({ dob: "1994-11-03", monthBorn: null, yearBorn: null })).toEqual({
      dob: "1994-11-03",
      birth_year: 1994,
      birth_month: 11,
    });
  });

  it("keeps dob null and stores year + month when only Year Born and Month Born are provided (never fabricates -01-01)", () => {
    expect(parseSheetBirthInfo({ dob: "", monthBorn: "May", yearBorn: "1996" })).toEqual({
      dob: null,
      birth_year: 1996,
      birth_month: 5,
    });
    expect(parseSheetBirthInfo({ dob: "", monthBorn: "12", yearBorn: "1993" })).toEqual({
      dob: null,
      birth_year: 1993,
      birth_month: 12,
    });
  });

  it("keeps dob and birth_month null when only Year Born is provided (never fabricates -01-01)", () => {
    expect(parseSheetBirthInfo({ dob: "", monthBorn: "", yearBorn: "1998" })).toEqual({
      dob: null,
      birth_year: 1998,
      birth_month: null,
    });
    expect(parseSheetBirthInfo({ dob: "", monthBorn: "", yearBorn: "" })).toEqual({
      dob: null,
      birth_year: null,
      birth_month: null,
    });
  });

  it("formats Date of Birth vs Birth Month & Year vs Year of Birth cleanly", () => {
    expect(formatMemberBirthDisplay({ dob: "1996-05-12", birth_year: 1996, birth_month: 5 })).toEqual({
      label: "Date of Birth",
      value: "12 May 1996",
      isPartial: false,
    });
    expect(formatMemberBirthDisplay({ dob: null, birth_year: 1996, birth_month: 5 })).toEqual({
      label: "Birth Month & Year",
      value: "May 1996",
      isPartial: true,
    });
    expect(formatMemberBirthDisplay({ dob: null, birth_year: 1998, birth_month: null })).toEqual({
      label: "Year of Birth",
      value: "1998",
      isPartial: true,
    });
    expect(formatMemberBirthDisplay({ dob: null, birth_year: null, birth_month: null })).toBeNull();
    expect(formatMemberBirthDisplay(null)).toBeNull();
  });

  it("computes age from full DOB, year + month, year only, or raw DOB string", () => {
    const refDate = new Date("2026-06-15T00:00:00Z");
    // Full DOB: birthday passed vs upcoming in June 2026
    expect(computeMemberAge({ dob: "1996-05-12" }, refDate)).toBe(30);
    expect(computeMemberAge({ dob: "1996-08-20" }, refDate)).toBe(29);

    // Year + Month: month passed/current vs future month in 2026
    expect(computeMemberAge({ dob: null, birth_year: 1996, birth_month: 5 }, refDate)).toBe(30);
    expect(computeMemberAge({ dob: null, birth_year: 1996, birth_month: 6 }, refDate)).toBe(30);
    expect(computeMemberAge({ dob: null, birth_year: 1996, birth_month: 9 }, refDate)).toBe(29);

    // Year only: referenceYear - birth_year
    expect(computeMemberAge({ dob: null, birth_year: 1998, birth_month: null }, refDate)).toBe(28);

    // Backward-compatible string input
    expect(computeMemberAge("1996-05-12", refDate)).toBe(30);
    expect(computeMemberAge(null, refDate)).toBeNull();
  });

  it("hasFullDob returns true only for a valid full YYYY-MM-DD date", () => {
    expect(hasFullDob({ dob: "1996-05-12", birth_year: 1996, birth_month: 5 })).toBe(true);
    expect(hasFullDob({ dob: null, birth_year: 1996, birth_month: 5 })).toBe(false);
    expect(hasFullDob({ dob: null, birth_year: 1998, birth_month: null })).toBe(false);
    expect(hasFullDob({ dob: "" })).toBe(false);
    expect(hasFullDob(null)).toBe(false);
  });
});
