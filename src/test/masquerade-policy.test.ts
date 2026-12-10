import { describe, it, expect } from "vitest";
import {
  decideAbandon,
  decideMasqueradeAction,
  decideStart,
  decideStop,
  isMasqueradeUserId,
  masqueradeEndUpdate,
  masqueradeSessionInsert,
  publicStartResponse,
} from "../../supabase/functions/masquerade/policy";

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MASQ = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const readyTarget = {
  callerIsGlobalAdmin: true,
  callerUserId: ADMIN,
  targetUserId: TARGET,
  targetExists: true,
  targetIsGlobalAdmin: false,
  targetEmail: "member@example.com",
  hasOpenSession: false,
};

describe("masquerade policy", () => {
  it("recognizes only the three masquerade actions and canonical user ids", () => {
    expect(decideMasqueradeAction("start")).toBe("start");
    expect(decideMasqueradeAction("stop")).toBe("stop");
    expect(decideMasqueradeAction("abandon")).toBe("abandon");
    expect(decideMasqueradeAction("delete")).toBeNull();
    expect(decideMasqueradeAction("")).toBeNull();
    expect(decideMasqueradeAction(null)).toBeNull();
    expect(decideMasqueradeAction(1)).toBeNull();
    expect(isMasqueradeUserId(`  ${TARGET}  `)).toBe(true);
    expect(isMasqueradeUserId("not-a-uuid")).toBe(false);
    expect(isMasqueradeUserId("")).toBe(false);
  });

  it("allows start only for a Global Admin acting as a different non-admin with an email", () => {
    expect(decideStart({ ...readyTarget, callerIsGlobalAdmin: false })).toEqual({
      allow: false,
      status: 403,
      error: "Only a Global Admin can masquerade.",
    });
    expect(decideStart({ ...readyTarget, targetUserId: "nope" })).toEqual({
      allow: false,
      status: 400,
      error: "Enter a valid user id.",
    });
    expect(decideStart({ ...readyTarget, targetUserId: `  ${ADMIN}  ` })).toEqual({
      allow: false,
      status: 400,
      error: "You cannot act as your own account.",
    });
    expect(decideStart({ ...readyTarget, hasOpenSession: true })).toEqual({
      allow: false,
      status: 409,
      error: "Switch back before acting as someone else.",
    });
    expect(decideStart({ ...readyTarget, targetExists: false })).toEqual({
      allow: false,
      status: 404,
      error: "That user was not found.",
    });
    expect(decideStart({ ...readyTarget, targetIsGlobalAdmin: true })).toEqual({
      allow: false,
      status: 403,
      error: "You cannot act as another Global Admin.",
    });
    expect(decideStart({ ...readyTarget, targetEmail: null })).toMatchObject({ status: 400 });
    expect(decideStart({ ...readyTarget, targetEmail: "   " })).toEqual({
      allow: false,
      status: 400,
      error: "That account has no email address.",
    });
    expect(decideStart({ ...readyTarget, targetUserId: `  ${TARGET}  `, targetEmail: "  Member@Example.com  " })).toEqual({
      allow: true,
      action: "start",
      targetUserId: TARGET,
      targetEmail: "Member@Example.com",
    });
  });

  it("stops only the caller's own session and treats a second stop as already ended", () => {
    const open = {
      callerIsGlobalAdmin: true,
      callerUserId: ADMIN,
      masqueradeId: MASQ,
      sessionFound: true,
      sessionAdminUserId: ADMIN,
      sessionOpen: true,
    };
    expect(decideStop({ ...open, callerIsGlobalAdmin: false })).toEqual({
      allow: false,
      status: 403,
      error: "Only a Global Admin can masquerade.",
    });
    expect(decideStop({ ...open, masqueradeId: "nope" })).toEqual({
      allow: false,
      status: 400,
      error: "Enter a valid masquerade id.",
    });
    expect(decideStop({ ...open, sessionFound: false })).toEqual({
      allow: false,
      status: 404,
      error: "That masquerade session was not found.",
    });
    expect(decideStop({ ...open, sessionAdminUserId: OTHER })).toEqual({
      allow: false,
      status: 403,
      error: "That masquerade session belongs to another admin.",
    });
    expect(decideStop({ ...open, masqueradeId: `  ${MASQ}  ` })).toEqual({
      allow: true,
      action: "stop",
      masqueradeId: MASQ,
      alreadyEnded: false,
    });
    expect(decideStop({ ...open, sessionOpen: false })).toMatchObject({
      allow: true,
      alreadyEnded: true,
    });
  });

  it("lets a Global Admin abandon open sessions and refuses everyone else", () => {
    expect(decideAbandon(false)).toEqual({
      allow: false,
      status: 403,
      error: "Only a Global Admin can masquerade.",
    });
    expect(decideAbandon(true)).toEqual({ allow: true, action: "abandon" });
  });

  it("builds audit writes that never include the magic-link token", () => {
    const token = "hashed-token-secret";
    const row = masqueradeSessionInsert(ADMIN, TARGET);
    expect(row).toEqual({ admin_user_id: ADMIN, target_user_id: TARGET });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(Object.keys(row).sort()).toEqual(["admin_user_id", "target_user_id"]);

    expect(masqueradeEndUpdate("2026-12-10T18:00:00.000Z", "switch_back")).toEqual({
      ended_at: "2026-12-10T18:00:00.000Z",
      end_reason: "switch_back",
    });
    expect(masqueradeEndUpdate("2026-12-10T18:00:00.000Z", "abandon").end_reason).toBe("abandon");

    const response = publicStartResponse(MASQ, token);
    expect(response).toEqual({ masquerade_id: MASQ, token_hash: token });
    expect(JSON.stringify(row)).not.toContain(response.token_hash);
  });
});
