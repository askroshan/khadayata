import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isPlaceholderFirstName,
  isPlaceholderLastName,
  cleanMemberNameParts,
  hasRealMemberName,
  formatMemberName,
  getMemberInitials,
} from "@/lib/member-name";
import {
  isPlaceholderNamePart,
  sanitizeInviteNamePart,
  isStubMemberRow,
  buildInviteAuthMetadata,
  buildInviteMemberPatch,
  pickInviteGreetingName,
} from "../../supabase/functions/bulk-invite/name-utils";

describe("src/lib/member-name (single source of truth display helper)", () => {
  it("detects placeholder first and last names across variants", () => {
    expect(isPlaceholderFirstName(null)).toBe(true);
    expect(isPlaceholderFirstName(undefined)).toBe(true);
    expect(isPlaceholderFirstName("")).toBe(true);
    expect(isPlaceholderFirstName("   ")).toBe(true);
    expect(isPlaceholderFirstName("Member")).toBe(true);
    expect(isPlaceholderFirstName(" member ")).toBe(true);
    expect(isPlaceholderFirstName("Verification")).toBe(true);
    expect(isPlaceholderFirstName("Pending")).toBe(true);
    expect(isPlaceholderFirstName("Pending", "Verification")).toBe(true);
    expect(isPlaceholderFirstName("Pending", "Member")).toBe(true);
    expect(isPlaceholderFirstName("Pending", "")).toBe(true);
    expect(isPlaceholderFirstName("Pending", "One")).toBe(false);
    expect(isPlaceholderFirstName("Aarav", "Shah")).toBe(false);

    expect(isPlaceholderLastName(null)).toBe(true);
    expect(isPlaceholderLastName(undefined)).toBe(true);
    expect(isPlaceholderLastName("")).toBe(true);
    expect(isPlaceholderLastName("   ")).toBe(true);
    expect(isPlaceholderLastName("Member")).toBe(true);
    expect(isPlaceholderLastName("MEMBER")).toBe(true);
    expect(isPlaceholderLastName("Verification")).toBe(true);
    expect(isPlaceholderLastName("Shah")).toBe(false);
  });

  it("cleans placeholder parts and detects whether a member has a real name", () => {
    expect(cleanMemberNameParts(null)).toEqual({
      firstName: "",
      middleNames: "",
      lastName: "",
    });
    expect(cleanMemberNameParts({})).toEqual({
      firstName: "",
      middleNames: "",
      lastName: "",
    });
    expect(
      cleanMemberNameParts({ first_name: "Member", last_name: "Member" }),
    ).toEqual({ firstName: "", middleNames: "", lastName: "" });
    expect(
      cleanMemberNameParts({ first_name: "Pending", last_name: "Verification" }),
    ).toEqual({ firstName: "", middleNames: "", lastName: "" });
    expect(
      cleanMemberNameParts({ first_name: "Priya", last_name: "Member" }),
    ).toEqual({ firstName: "Priya", middleNames: "", lastName: "" });
    expect(
      cleanMemberNameParts({ first_name: "Priya", last_name: "Verification" }),
    ).toEqual({ firstName: "Priya", middleNames: "", lastName: "" });
    expect(
      cleanMemberNameParts({ first_name: "Member", last_name: "Shah" }),
    ).toEqual({ firstName: "", middleNames: "", lastName: "Shah" });
    expect(
      cleanMemberNameParts({
        first_name: "  Aarav ",
        middle_names: " R ",
        last_name: " Shah ",
      }),
    ).toEqual({ firstName: "Aarav", middleNames: "R", lastName: "Shah" });

    expect(hasRealMemberName(null)).toBe(false);
    expect(hasRealMemberName({ first_name: "Member", last_name: "Member" })).toBe(false);
    expect(hasRealMemberName({ first_name: "Pending", last_name: "Verification" })).toBe(false);
    expect(hasRealMemberName({ first_name: "Priya", last_name: "Member" })).toBe(true);
    expect(hasRealMemberName({ first_name: "Member", last_name: "Shah" })).toBe(true);
    expect(hasRealMemberName({ first_name: "Pending", last_name: "One" })).toBe(true);
  });

  it("formats member names with canonical precedence (real name > email > custom fallback > default)", () => {
    expect(
      formatMemberName({ first_name: "Member", last_name: "Member" }),
    ).toBe("Pending Onboarding");
    expect(
      formatMemberName({ first_name: "Pending", last_name: "Verification" }),
    ).toBe("Pending Onboarding");
    expect(
      formatMemberName({ first_name: "Pending", last_name: "Member" }),
    ).toBe("Pending Onboarding");
    expect(
      formatMemberName(
        { first_name: "Member", last_name: "Member" },
        { email: "  invitee@example.com  " },
      ),
    ).toBe("invitee@example.com");
    expect(
      formatMemberName(
        { first_name: "Member", last_name: "Member" },
        { email: "   ", fallback: "A KhadayataOnline Member" },
      ),
    ).toBe("A KhadayataOnline Member");
    expect(
      formatMemberName({ first_name: "Priya", last_name: "Member" }),
    ).toBe("Priya");
    expect(
      formatMemberName({ first_name: "Priya", last_name: "Verification" }),
    ).toBe("Priya");
    expect(
      formatMemberName({ first_name: "Member", last_name: "Shah" }),
    ).toBe("Shah");
    expect(
      formatMemberName({ first_name: "Pending", last_name: "One" }),
    ).toBe("Pending One");
    expect(
      formatMemberName(
        { first_name: "Aarav", middle_names: "Kumar", last_name: "Shah" },
        { includeMiddle: true },
      ),
    ).toBe("Aarav Kumar Shah");
    expect(
      formatMemberName(
        { first_name: "Aarav", middle_names: "Kumar", last_name: "Shah" },
        { includeMiddle: false },
      ),
    ).toBe("Aarav Shah");
  });

  it("computes initials safely without placeholder leakage", () => {
    expect(getMemberInitials({ first_name: "Aarav", last_name: "Shah" })).toBe("AS");
    expect(getMemberInitials({ first_name: "Priya", last_name: "Member" })).toBe("P");
    expect(getMemberInitials({ first_name: "Member", last_name: "Shah" })).toBe("S");
    expect(
      getMemberInitials({ first_name: "Member", last_name: "Member" }, "ravi@example.com"),
    ).toBe("R");
    expect(getMemberInitials({ first_name: "Member", last_name: "Member" }, "  ")).toBe("?");
    expect(getMemberInitials(null)).toBe("?");
  });
});

describe("supabase/functions/bulk-invite/name-utils (canonical invite persistence)", () => {
  it("strips placeholder names and never stores Member/Pending/Verification", () => {
    expect(isPlaceholderNamePart(null)).toBe(true);
    expect(isPlaceholderNamePart("  ")).toBe(true);
    expect(isPlaceholderNamePart("Member")).toBe(true);
    expect(isPlaceholderNamePart("pending")).toBe(true);
    expect(isPlaceholderNamePart("Verification")).toBe(true);
    expect(isPlaceholderNamePart("Rohan")).toBe(false);

    expect(sanitizeInviteNamePart("Member", "first")).toBe("");
    expect(sanitizeInviteNamePart("Pending", "first")).toBe("");
    expect(sanitizeInviteNamePart("Verification", "last")).toBe("");
    expect(sanitizeInviteNamePart("  Priya  ", "first")).toBe("Priya");
    expect(sanitizeInviteNamePart("  Patel ", "last")).toBe("Patel");
  });

  it("identifies stub member rows accurately", () => {
    expect(isStubMemberRow(null)).toBe(true);
    expect(isStubMemberRow({ first_name: "", last_name: "" })).toBe(true);
    expect(isStubMemberRow({ first_name: "Pending", last_name: "Verification" })).toBe(true);
    expect(isStubMemberRow({ first_name: "Member", last_name: "Member" })).toBe(true);
    expect(isStubMemberRow({ first_name: "Priya", last_name: "Member" })).toBe(false);
    expect(isStubMemberRow({ first_name: "Aarav", last_name: "Shah" })).toBe(false);
  });

  it("builds auth metadata only with real non-placeholder names", () => {
    expect(buildInviteAuthMetadata(undefined, undefined)).toEqual({});
    expect(buildInviteAuthMetadata("Member", "Member")).toEqual({});
    expect(buildInviteAuthMetadata("  Priya ", "Member")).toEqual({ first_name: "Priya" });
    expect(buildInviteAuthMetadata("", "Shah")).toEqual({ last_name: "Shah" });
    expect(buildInviteAuthMetadata("Aarav", "Shah")).toEqual({
      first_name: "Aarav",
      last_name: "Shah",
    });
  });

  it("never overwrites existing real names on re-invite and leaves unnamed invites empty in DB", () => {
    // Unnamed bulk invite on new user -> empty strings, never "Member Member"
    expect(
      buildInviteMemberPatch(null, { first_name: "", last_name: "", chapter_id: "ch-1" }),
    ).toEqual({ first_name: "", last_name: "", chapter_id: "ch-1" });

    // Unnamed bulk invite with placeholder input -> empty strings
    expect(
      buildInviteMemberPatch(null, { first_name: "Member", last_name: "Member", chapter_id: null }),
    ).toEqual({ first_name: "", last_name: "", chapter_id: null });

    // Re-inviting existing member who already has a real name via bulk invite -> preserves existing real name!
    expect(
      buildInviteMemberPatch(
        { first_name: "Neha", last_name: "Parikh", chapter_id: "ch-existing" },
        { first_name: "", last_name: "", chapter_id: "ch-new" },
      ),
    ).toEqual({ first_name: "Neha", last_name: "Parikh", chapter_id: "ch-new" });

    // Re-inviting existing placeholder row with a real name -> fills the real name and clears placeholder last name
    expect(
      buildInviteMemberPatch(
        { first_name: "Member", last_name: "Member", chapter_id: "ch-1" },
        { first_name: "Neha", last_name: "", chapter_id: null },
      ),
    ).toEqual({ first_name: "Neha", last_name: "", chapter_id: "ch-1" });

    // Re-inviting existing real member via single invite (overwriteExisting: true) updates supplied real fields and keeps existing real last_name if omitted
    expect(
      buildInviteMemberPatch(
        { first_name: "Old", last_name: "Patel", chapter_id: "ch-1" },
        { first_name: "New", last_name: "", chapter_id: "" },
        { overwriteExisting: true },
      ),
    ).toEqual({ first_name: "New", last_name: "Patel", chapter_id: "ch-1" });

    expect(
      buildInviteMemberPatch(
        { first_name: "Old", last_name: "Patel", chapter_id: "ch-1" },
        { first_name: "New", last_name: "Shah", chapter_id: "ch-2" },
        { overwriteExisting: true },
      ),
    ).toEqual({ first_name: "New", last_name: "Shah", chapter_id: "ch-2" });

    expect(
      buildInviteMemberPatch(
        { first_name: "Old", last_name: "Patel", chapter_id: "ch-1" },
        { first_name: "", last_name: "Shah", chapter_id: "ch-2" },
        { overwriteExisting: true },
      ),
    ).toEqual({ first_name: "Old", last_name: "Shah", chapter_id: "ch-2" });
  });

  it("picks greeting name strictly for email rendering without mutating DB", () => {
    expect(pickInviteGreetingName({ first_name: "Neha", last_name: "Parikh" }, "Ignored")).toBe("Neha");
    expect(pickInviteGreetingName({ first_name: "Member", last_name: "Member" }, "Priya")).toBe("Priya");
    expect(pickInviteGreetingName({ first_name: "Pending", last_name: "Verification" }, "")).toBe("Member");
    expect(pickInviteGreetingName(null, "Member")).toBe("Member");
  });
});

describe("Single source of truth architecture contracts", () => {
  const root = resolve(__dirname, "../..");

  it("bulk-invite and invite-member use name-utils and never hardcode Member into DB/auth writes", () => {
    const bulkSrc =
      readFileSync(resolve(root, "supabase/functions/bulk-invite/index.ts"), "utf8") +
      "\n" +
      readFileSync(resolve(root, "supabase/functions/bulk-invite/handler.ts"), "utf8");
    const inviteSrc =
      readFileSync(resolve(root, "supabase/functions/invite-member/index.ts"), "utf8") +
      "\n" +
      readFileSync(resolve(root, "supabase/functions/invite-member/handler.ts"), "utf8");

    expect(bulkSrc).toContain("./name-utils.ts");
    expect(bulkSrc).not.toMatch(/last_name:\s*["']Member["']/);
    expect(bulkSrc).not.toMatch(/first_name\?\.trim\(\)\s*\|\|\s*["']Member["']/);

    expect(inviteSrc).toContain("../bulk-invite/name-utils.ts");
    expect(inviteSrc).not.toMatch(/last_name\?\.trim\(\)\s*\|\|\s*["']Member["']/);
  });

  it("MatrimonialProfileDetail reads sender name from public.members, not user_metadata", () => {
    const detailSrc = readFileSync(resolve(root, "src/pages/MatrimonialProfileDetail.tsx"), "utf8");
    expect(detailSrc).not.toMatch(/user_metadata\?\.first_name/);
    expect(detailSrc).toContain("formatMemberName");
  });

  it("migration 20261202000001 updates handle_new_user, relaxes non-onboarded CHECK, and uses zero DELETE FROM", () => {
    const migrationSrc = readFileSync(
      resolve(root, "supabase/migrations/20261202000001_single_source_of_truth_member_names.sql"),
      "utf8",
    );
    expect(migrationSrc).not.toMatch(/DELETE\s+FROM/i);
    expect(migrationSrc).toContain("handle_new_user");
    expect(migrationSrc).toContain("SET search_path = public");
    expect(migrationSrc).toContain("REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC");
    expect(migrationSrc).toContain("onboarding_completed = false");
    expect(migrationSrc).toContain("family_invitations");

    const deploySrc = readFileSync(resolve(root, ".github/workflows/deploy.yml"), "utf8");
    expect(deploySrc).toContain("20261202000001_single_source_of_truth_member_names.sql");
  });
});
