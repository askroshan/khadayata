import { describe, expect, it } from "vitest";
import {
  archiveThenDeletePlan,
  isOwnMatrimonialProfile,
  isProfileTiedToAccount,
  matrimonialManageActions,
  matrimonialManageMode,
  normalizeProfileEmail,
  ownMatrimonialProfileFilters,
  partnerPreferenceLines,
  pickOwnMatrimonialProfile,
  profileTieFromRow,
} from "@/lib/matrimonial-profile-archive";

describe("matrimonial profile archive ownership", () => {
  it("normalizes profile emails", () => {
    expect(normalizeProfileEmail("  A@B.C ")).toBe("a@b.c");
    expect(normalizeProfileEmail(null)).toBe("");
    expect(normalizeProfileEmail(undefined)).toBe("");
  });

  it("allows a tie by user id, member email, or contact email", () => {
    expect(
      isProfileTiedToAccount(
        { memberUserId: "user-1", memberEmail: "other@example.com", contactEmail: "other@example.com" },
        { userId: "user-1", email: "" },
      ),
    ).toBe(true);
    expect(
      isProfileTiedToAccount(
        { memberUserId: "child", memberEmail: "Parent@Example.com", contactEmail: null },
        { userId: "parent", email: "parent@example.com" },
      ),
    ).toBe(true);
    expect(
      isProfileTiedToAccount(
        { memberUserId: "child", memberEmail: null, contactEmail: "  Candidate@Example.com " },
        { userId: "parent", email: "candidate@example.com" },
      ),
    ).toBe(true);
    expect(
      isProfileTiedToAccount(
        { memberUserId: null, memberEmail: "a@example.com", contactEmail: null },
        { userId: null, email: "a@example.com" },
      ),
    ).toBe(true);
  });

  it("rejects a missing profile, a blank email, another user, and a guardian-only login", () => {
    expect(isProfileTiedToAccount(null, { userId: "user-1", email: "a@example.com" })).toBe(false);
    expect(isProfileTiedToAccount(undefined, { userId: "user-1", email: "a@example.com" })).toBe(false);
    expect(
      isProfileTiedToAccount(
        { memberUserId: "child", memberEmail: "", contactEmail: "" },
        { userId: "", email: "   " },
      ),
    ).toBe(false);
    expect(
      isProfileTiedToAccount(
        { memberUserId: "child", memberEmail: "child@example.com", contactEmail: "child@example.com" },
        { userId: "stranger", email: "stranger@example.com" },
      ),
    ).toBe(false);
    expect(
      isProfileTiedToAccount(
        { memberUserId: "child", memberEmail: "child@example.com", contactEmail: "child@example.com" },
        { userId: "guardian", email: "" },
      ),
    ).toBe(false);
  });

  it("keeps an email with a dot out of the PostgREST or filter", () => {
    expect(ownMatrimonialProfileFilters([" member-1 ", "member-1", ""], "Owner@Example.com")).toEqual({
      memberOr: "member_id.eq.member-1,guardian_member_id.eq.member-1",
      contactEmail: "owner@example.com",
    });
    expect(ownMatrimonialProfileFilters([], "   ")).toEqual({ memberOr: "", contactEmail: null });
    expect(ownMatrimonialProfileFilters(["member-1"], null).contactEmail).toBeNull();
  });

  it("reads imported partner preference keys and a summary fallback", () => {
    expect(partnerPreferenceLines(null, null)).toEqual([]);
    expect(partnerPreferenceLines({
      age_range: "25-30",
      min_age: 21,
      age_min: 22,
      max_age: 35,
      min_height: 150,
      max_height: 180,
      preferred_diet: "Vegetarian",
      preferred_marital_status: "Never Married",
      preferred_manglik: "No",
      education: ["Masters", ""],
      preferred_occupation: "Engineer",
      citizenship: ["USA", "India"],
      other_aspects: "Family oriented",
    }, "Unused summary")).toEqual([
      { label: "Age range", value: "25-30" },
      { label: "Height range", value: "150 - 180 cm" },
      { label: "Diet", value: "Vegetarian" },
      { label: "Marital status", value: "Never Married" },
      { label: "Manglik", value: "No" },
      { label: "Education", value: "Masters" },
      { label: "Occupation", value: "Engineer" },
      { label: "Citizenship", value: "USA, India" },
      { label: "Other", value: "Family oriented" },
    ]);
    expect(partnerPreferenceLines({ age_min: 26, min_height: 160, preferred_education: "PhD" }, "Kind")).toEqual([
      { label: "Age range", value: "26" },
      { label: "Height range", value: "160 cm" },
      { label: "Education", value: "PhD" },
      { label: "Other", value: "Kind" },
    ]);
    expect(partnerPreferenceLines({ age_min: 24, age_max: 29 }, "  ")).toEqual([
      { label: "Age range", value: "24 - 29" },
    ]);
    expect(partnerPreferenceLines({ max_age: 40, max_height: 190 }, undefined)).toEqual([
      { label: "Age range", value: "40" },
      { label: "Height range", value: "190 cm" },
    ]);
  });

  it("picks the owner's imported row once when member and email queries both return it", () => {
    const owner = { memberId: "member-1", email: "owner@example.com", userId: "user-1" };
    const imported = {
      id: "profile-1",
      member_id: "stub",
      contact_email: "owner@example.com",
      member: null,
    };
    const stranger = {
      id: "profile-2",
      member_id: "other",
      guardian_member_id: "parent",
      contact_email: "other@example.com",
      member: { email: "other@example.com", user_id: "other-user" },
    };
    expect(pickOwnMatrimonialProfile(null, undefined, owner)).toBeNull();
    expect(pickOwnMatrimonialProfile([stranger, stranger, imported], [imported], owner)).toEqual(imported);
    expect(pickOwnMatrimonialProfile([stranger], [], owner)).toBeNull();
    expect(
      pickOwnMatrimonialProfile(
        [{ id: "profile-3", member_id: "child", guardian_member_id: "member-1", member: { email: null, user_id: null } }],
        undefined,
        owner,
      )?.id,
    ).toBe("profile-3");
  });

  it("shows edit and partner preferences for an existing profile, and delete only when the account is tied", () => {
    expect(matrimonialManageActions(null, true)).toEqual({
      showEditor: false,
      showPartnerPreferences: false,
      showDelete: false,
      showCreate: false,
      showVouch: false,
    });
    expect(matrimonialManageActions("existing", false)).toEqual({
      showEditor: true,
      showPartnerPreferences: true,
      showDelete: false,
      showCreate: false,
      showVouch: false,
    });
    expect(matrimonialManageActions("existing", true).showDelete).toBe(true);
    expect(matrimonialManageActions("create", true)).toMatchObject({ showCreate: true, showEditor: false, showVouch: false });
    expect(matrimonialManageActions("vouch", false)).toMatchObject({ showVouch: true, showCreate: false, showDelete: false });
  });

  it("ties a profile by the embedded member email, or by the signed-in member when that row is theirs", () => {
    expect(profileTieFromRow(
      { member_id: "stub", contact_email: "owner@example.com", member: { email: "stub@example.com", user_id: "stub-user" } },
      { id: "member-1", email: "owner@example.com", user_id: "user-1" },
    )).toEqual({
      contactEmail: "owner@example.com",
      memberEmail: "stub@example.com",
      memberUserId: "stub-user",
    });
    expect(profileTieFromRow(
      { member_id: "member-1", contact_email: null, member: { email: null, user_id: undefined } },
      { id: "member-1", email: "owner@example.com", user_id: "user-1" },
    )).toEqual({
      contactEmail: null,
      memberEmail: "owner@example.com",
      memberUserId: "user-1",
    });
    expect(profileTieFromRow(
      { member_id: "stub", contact_email: null, member: null },
      null,
    )).toEqual({
      contactEmail: null,
      memberEmail: null,
      memberUserId: null,
    });
    expect(profileTieFromRow(
      { member_id: "member-1", member: { email: undefined, user_id: null } },
      { id: "member-1" },
    )).toEqual({
      contactEmail: undefined,
      memberEmail: null,
      memberUserId: null,
    });
  });

  it("lets an imported profile be managed without a vouch, and requires a vouch only to create", () => {
    expect(matrimonialManageMode(true, 0)).toBe("existing");
    expect(matrimonialManageMode(true, null)).toBe("existing");
    expect(matrimonialManageMode(true, undefined)).toBe("existing");
    expect(matrimonialManageMode(true, 1)).toBe("existing");
    expect(matrimonialManageMode(false, 0)).toBe("vouch");
    expect(matrimonialManageMode(false, null)).toBe("vouch");
    expect(matrimonialManageMode(false, undefined)).toBe("vouch");
    expect(matrimonialManageMode(false, 1)).toBe("create");
    expect(matrimonialManageMode(false, 3)).toBe("create");
  });

  it("treats a sheet import as the owner's profile by member, guardian, or email", () => {
    const owner = { memberId: "member-1", email: "owner@example.com", userId: "user-1" };
    expect(isOwnMatrimonialProfile({ memberId: "member-1" }, owner)).toBe(true);
    expect(isOwnMatrimonialProfile({ memberId: "child", guardianMemberId: "member-1" }, owner)).toBe(true);
    expect(
      isOwnMatrimonialProfile(
        { memberId: "import-stub", contactEmail: "Owner@Example.com" },
        owner,
      ),
    ).toBe(true);
    expect(
      isOwnMatrimonialProfile(
        { memberId: "import-stub", memberEmail: "owner@example.com", memberUserId: "user-1" },
        owner,
      ),
    ).toBe(true);
    expect(
      isOwnMatrimonialProfile(
        { memberId: "someone", guardianMemberId: "other-parent", contactEmail: "other@example.com", memberUserId: "other" },
        owner,
      ),
    ).toBe(false);
  });

  it("plans archive before delete and rejects a blank profile id", () => {
    expect(archiveThenDeletePlan("profile-1")).toEqual(["archive", "delete"]);
    expect(() => archiveThenDeletePlan("   ")).toThrow(/missing profile/);
  });
});
