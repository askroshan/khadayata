import { describe, expect, it } from "vitest";
import {
  archiveThenDeletePlan,
  isOwnMatrimonialProfile,
  isProfileTiedToAccount,
  matrimonialManageMode,
  normalizeProfileEmail,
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
