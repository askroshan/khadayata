import { describe, it, expect } from "vitest";
import {
  CITIZENSHIP_OPTIONS,
  normalizeCitizenshipToken,
  parseCitizenships,
  formatCitizenships,
  hasCitizenship,
} from "@/lib/citizenship";

describe("citizenship utilities (single and dual citizenship)", () => {
  it("normalizes common country/nationality aliases canonically", () => {
    expect(normalizeCitizenshipToken("Indian")).toBe("India");
    expect(normalizeCitizenshipToken("  us ")).toBe("USA");
    expect(normalizeCitizenshipToken("United States of America")).toBe("USA");
    expect(normalizeCitizenshipToken("United Kingdom")).toBe("UK");
    expect(normalizeCitizenshipToken("United Arab Emirates")).toBe("UAE");
    expect(normalizeCitizenshipToken("Canada")).toBe("Canada");
  });

  it("parses single, dual, and delimited citizenships without truncation", () => {
    expect(parseCitizenships("India")).toEqual(["India"]);
    expect(parseCitizenships("USA, Canada")).toEqual(["USA", "Canada"]);
    expect(parseCitizenships("Canada, India")).toEqual(["Canada", "India"]);
    expect(parseCitizenships("USA / UK & India")).toEqual(["USA", "UK", "India"]);
    expect(parseCitizenships(["us", "USA", "Canada"])).toEqual(["USA", "Canada"]);
    expect(parseCitizenships("")).toEqual([]);
    expect(parseCitizenships(null)).toEqual([]);
  });

  it("formats dual citizenships cleanly and checks membership", () => {
    expect(formatCitizenships(["USA", "Canada"])).toBe("USA, Canada");
    expect(formatCitizenships("Canada, India")).toBe("Canada, India");
    expect(formatCitizenships([])).toBeNull();
    expect(hasCitizenship("USA, Canada", "Canada")).toBe(true);
    expect(hasCitizenship("USA, Canada", "us")).toBe(true);
    expect(hasCitizenship("USA, Canada", "India")).toBe(false);
    expect(CITIZENSHIP_OPTIONS).toContain("USA");
    expect(CITIZENSHIP_OPTIONS).toContain("Canada");
  });
});
