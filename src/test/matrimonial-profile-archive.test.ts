import { describe, expect, it } from "vitest";
import {
  archiveThenDeletePlan,
  isProfileTiedToAccount,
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

  it("plans archive before delete and rejects a blank profile id", () => {
    expect(archiveThenDeletePlan("profile-1")).toEqual(["archive", "delete"]);
    expect(() => archiveThenDeletePlan("   ")).toThrow(/missing profile/);
  });
});
