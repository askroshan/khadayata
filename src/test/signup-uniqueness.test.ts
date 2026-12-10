import { describe, expect, it } from "vitest";
import {
  DUPLICATE_SIGNUP_MESSAGE,
  isDuplicateSignup,
  normalizeSignupEmail,
} from "@/lib/signup-uniqueness";

describe("signup uniqueness", () => {
  it("normalizes signup emails by trimming and lowercasing", () => {
    expect(normalizeSignupEmail("  Roshan@Example.COM ")).toBe("roshan@example.com");
    expect(normalizeSignupEmail("")).toBe("");
    expect(normalizeSignupEmail("   ")).toBe("");
  });

  it("exports the duplicate-account message", () => {
    expect(DUPLICATE_SIGNUP_MESSAGE).toBe(
      "An account with this email already exists. Sign in instead.",
    );
  });

  it("treats already-registered, empty identities, and real errors as distinct", () => {
    expect(
      isDuplicateSignup({ error: { message: "User already registered" }, user: null }),
    ).toBe(true);
    expect(
      isDuplicateSignup({ error: { message: "A user with this email address has already been registered" }, user: null }),
    ).toBe(true);
    expect(
      isDuplicateSignup({ error: { message: "Email already exists" }, user: { identities: [{ id: "1" }] } }),
    ).toBe(true);
    expect(
      isDuplicateSignup({ error: { message: "Password should be at least 6 characters" }, user: null }),
    ).toBe(false);
    expect(
      isDuplicateSignup({ error: null, user: { identities: [] } }),
    ).toBe(true);
    expect(
      isDuplicateSignup({ error: null, user: { identities: [{ id: "abc" }] } }),
    ).toBe(false);
    expect(isDuplicateSignup({ error: null, user: null })).toBe(false);
    expect(isDuplicateSignup({ error: null, user: { identities: null } })).toBe(false);
    expect(isDuplicateSignup({ error: { message: "" }, user: { identities: [] } })).toBe(false);
  });
});
