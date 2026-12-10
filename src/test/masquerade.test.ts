import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MASQUERADE_STASH_KEY,
  abandonOpenMasquerade,
  beginMasquerade,
  canOfferMasquerade,
  clearStash,
  discardMasqueradeOnSignOut,
  endMasquerade,
  isUserId,
  logSafeMasqueradeSummary,
  masqueradeBannerCopy,
  parseStash,
  readStash,
  resolveMasqueradeState,
  syncMasqueradeState,
  writeStash,
  type MasqueradeDeps,
  type MasqueradeStash,
} from "@/lib/masquerade";

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MASQ = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ACCESS = "admin-access-token-secret";
const REFRESH = "admin-refresh-token-secret";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function stash(overrides: Partial<MasqueradeStash> = {}): MasqueradeStash {
  return {
    adminUserId: ADMIN,
    targetUserId: TARGET,
    targetLabel: "Pat Shah",
    masqueradeId: MASQ,
    accessToken: ACCESS,
    refreshToken: REFRESH,
    stashedAt: "2026-12-10T18:00:00.000Z",
    ...overrides,
  };
}

function deps(storage: Storage, overrides: Partial<MasqueradeDeps> = {}): MasqueradeDeps {
  return {
    getSession: vi.fn(async () => ({
      userId: ADMIN,
      accessToken: ACCESS,
      refreshToken: REFRESH,
    })),
    invoke: vi.fn(async () => ({
      data: { masquerade_id: MASQ, token_hash: "hash-1" },
      error: null,
    })),
    verifyOtp: vi.fn(async () => ({ error: null })),
    setSession: vi.fn(async () => ({ error: null })),
    storage,
    now: () => "2026-12-10T18:00:00.000Z",
    ...overrides,
  };
}

describe("masquerade identity and stash", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("accepts only canonical user ids", () => {
    expect(isUserId(TARGET)).toBe(true);
    expect(isUserId(`  ${TARGET}  `)).toBe(true);
    expect(isUserId("not-a-uuid")).toBe(false);
    expect(isUserId("11111111-1111-1111-1111-111111111111")).toBe(true);
    expect(isUserId("b0000009-cafe-0000-0000-000000000009")).toBe(true);
    expect(isUserId("11111111-1111-1111-1111-11111111111")).toBe(false);
    expect(isUserId("")).toBe(false);
  });

  it("round-trips a stash in localStorage and ignores a malformed value", () => {
    const saved = stash({ targetLabel: "  Pat Shah  " });
    writeStash(localStorage, saved);
    expect(localStorage.getItem(MASQUERADE_STASH_KEY)).toContain(ACCESS);
    expect(sessionStorage.getItem(MASQUERADE_STASH_KEY)).toBeNull();
    expect(readStash(localStorage)?.targetLabel).toBe("Pat Shah");

    localStorage.setItem(MASQUERADE_STASH_KEY, "not json");
    expect(readStash(localStorage)).toBeNull();
    expect(parseStash(null)).toBeNull();
    expect(parseStash("")).toBeNull();
    expect(parseStash("null")).toBeNull();
    expect(parseStash("\"x\"")).toBeNull();
    expect(parseStash("42")).toBeNull();
    expect(parseStash("[]")).toBeNull();
    expect(parseStash("{}")).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, adminUserId: "nope" }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, targetUserId: "" }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, masqueradeId: "nope" }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, accessToken: "" }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, refreshToken: 12 }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, targetLabel: "   " }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, targetLabel: 4 }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, stashedAt: "" }))).toBeNull();
    expect(parseStash(JSON.stringify({ ...saved, targetLabel: "  Rina  " }))?.targetLabel).toBe("Rina");
  });

  it("omits session tokens from the log-safe summary", () => {
    expect(logSafeMasqueradeSummary(null)).toEqual({
      adminUserId: null,
      targetUserId: null,
      masqueradeId: null,
    });
    const summary = logSafeMasqueradeSummary(stash());
    expect(summary).toEqual({
      adminUserId: ADMIN,
      targetUserId: TARGET,
      masqueradeId: MASQ,
    });
    expect(JSON.stringify(summary)).not.toContain(ACCESS);
    expect(JSON.stringify(summary)).not.toContain(REFRESH);
  });
});

describe("masquerade banner state", () => {
  it("shows the banner only while the session is the stashed target", () => {
    const saved = stash();
    expect(resolveMasqueradeState(null, null)).toEqual({
      banner: { active: false },
      discardStash: false,
    });
    expect(resolveMasqueradeState(null, saved).discardStash).toBe(true);
    expect(resolveMasqueradeState(ADMIN, saved)).toEqual({
      banner: { active: false },
      discardStash: true,
    });
    expect(resolveMasqueradeState(OTHER, saved).discardStash).toBe(true);
    expect(resolveMasqueradeState(TARGET, saved)).toEqual({
      banner: {
        active: true,
        adminUserId: ADMIN,
        targetUserId: TARGET,
        targetLabel: "Pat Shah",
        masqueradeId: MASQ,
      },
      discardStash: false,
    });
  });

  it("discards a stash when signed out, already admin, or on another user, and keeps it for the target", () => {
    const storage = memoryStorage();
    expect(syncMasqueradeState(ADMIN, storage)).toEqual({ active: false });

    writeStash(storage, stash());
    expect(syncMasqueradeState(null, storage)).toEqual({ active: false });
    expect(readStash(storage)).toBeNull();

    writeStash(storage, stash());
    expect(syncMasqueradeState(ADMIN, storage).active).toBe(false);
    expect(readStash(storage)).toBeNull();

    writeStash(storage, stash());
    expect(syncMasqueradeState(OTHER, storage).active).toBe(false);
    expect(readStash(storage)).toBeNull();

    writeStash(storage, stash());
    expect(syncMasqueradeState(TARGET, storage).active).toBe(true);
    expect(readStash(storage)?.accessToken).toBe(ACCESS);
  });

  it("builds switch-back copy and the members-tab offer", () => {
    expect(masqueradeBannerCopy("  Pat Shah ")).toEqual({
      message: "You are acting as Pat Shah. Changes are saved as this member.",
      actionLabel: "Switch back to admin",
    });
    expect(masqueradeBannerCopy("   ").message).toContain("this member");

    expect(canOfferMasquerade(false, TARGET, false)).toBe(false);
    expect(canOfferMasquerade(true, TARGET, true)).toBe(false);
    expect(canOfferMasquerade(true, "", false)).toBe(false);
    expect(canOfferMasquerade(true, null, false)).toBe(false);
    expect(canOfferMasquerade(true, undefined, false)).toBe(false);
    expect(canOfferMasquerade(true, "not-a-uuid", false)).toBe(false);
    expect(canOfferMasquerade(true, ` ${TARGET} `, false)).toBe(true);
  });
});

describe("beginMasquerade", () => {
  it("rejects an invalid id before touching the session", async () => {
    const storage = memoryStorage();
    const client = deps(storage);
    const result = await beginMasquerade(client, "nope", "Pat");
    expect(result).toEqual({ error: "Enter a valid user id." });
    expect(client.getSession).not.toHaveBeenCalled();
  });

  it("rejects a missing user, access token, or refresh token", async () => {
    const storage = memoryStorage();
    const noUser = deps(storage, {
      getSession: vi.fn(async () => ({ userId: null, accessToken: ACCESS, refreshToken: REFRESH })),
    });
    expect(await beginMasquerade(noUser, TARGET, "Pat")).toEqual({
      error: "You need an active admin session to act as a member.",
    });

    const noAccess = deps(storage, {
      getSession: vi.fn(async () => ({ userId: ADMIN, accessToken: null, refreshToken: REFRESH })),
    });
    expect((await beginMasquerade(noAccess, TARGET, "Pat")).error).toMatch(/active admin session/);

    const noRefresh = deps(storage, {
      getSession: vi.fn(async () => ({ userId: ADMIN, accessToken: ACCESS, refreshToken: null })),
    });
    expect((await beginMasquerade(noRefresh, TARGET, "Pat")).error).toMatch(/active admin session/);
  });

  it("rejects acting as yourself and a second masquerade", async () => {
    const storage = memoryStorage();
    const client = deps(storage);
    expect(await beginMasquerade(client, ADMIN, "Me")).toEqual({
      error: "You cannot act as your own account.",
    });
    expect(client.invoke).not.toHaveBeenCalled();

    writeStash(storage, stash());
    const acting = deps(storage, {
      getSession: vi.fn(async () => ({ userId: TARGET, accessToken: "t", refreshToken: "r" })),
    });
    expect((await beginMasquerade(acting, OTHER, "Other")).error).toMatch(/Switch back/);
    expect(acting.invoke).not.toHaveBeenCalled();
    expect(readStash(storage)?.masqueradeId).toBe(MASQ);
  });

  it("replaces a stale admin stash, swaps the session, and leaves the admin OTP flag alone", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash({ targetUserId: OTHER, targetLabel: "Old" }));
    const otpKey = `khadayata_admin_otp_verified:${ADMIN}`;
    sessionStorage.setItem(otpKey, "true");
    const client = deps(storage);
    const result = await beginMasquerade(client, `  ${TARGET}  `, "  Pat Shah  ");
    expect(result).toEqual({ error: null });
    expect(client.invoke).toHaveBeenCalledWith({ action: "start", target_user_id: TARGET });
    expect(client.verifyOtp).toHaveBeenCalledWith({ token_hash: "hash-1", type: "magiclink" });
    expect(readStash(storage)).toMatchObject({
      adminUserId: ADMIN,
      targetUserId: TARGET,
      targetLabel: "Pat Shah",
      masqueradeId: MASQ,
      accessToken: ACCESS,
      refreshToken: REFRESH,
      stashedAt: "2026-12-10T18:00:00.000Z",
    });
    expect(sessionStorage.getItem(otpKey)).toBe("true");
  });

  it("stamps the stash with the current time when no clock is injected", async () => {
    const storage = memoryStorage();
    const client = deps(storage);
    delete client.now;
    const result = await beginMasquerade(client, TARGET, "   ");
    expect(result.error).toBeNull();
    expect(readStash(storage)?.targetLabel).toBe("this member");
    expect(readStash(storage)?.stashedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("does not stash when start fails or the token is unusable", async () => {
    const storage = memoryStorage();
    const preferred = deps(storage, {
      invoke: vi.fn(async () => ({
        data: { error: "Only a Global Admin can masquerade." },
        error: { message: "Edge Function returned a non-2xx status code" },
      })),
    });
    expect((await beginMasquerade(preferred, TARGET, "Pat")).error).toBe(
      "Only a Global Admin can masquerade.",
    );
    expect(readStash(storage)).toBeNull();

    const network = deps(storage, {
      invoke: vi.fn(async () => ({ data: null, error: { message: "network" } })),
    });
    expect((await beginMasquerade(network, TARGET, "Pat")).error).toBe("network");

    const badId = deps(storage, {
      invoke: vi.fn(async () => ({ data: { masquerade_id: "nope", token_hash: "hash" }, error: null })),
    });
    expect((await beginMasquerade(badId, TARGET, "Pat")).error).toBe("Could not start masquerade.");

    const blankHash = deps(storage, {
      invoke: vi.fn(async () => ({ data: { masquerade_id: MASQ, token_hash: "  " }, error: null })),
    });
    expect((await beginMasquerade(blankHash, TARGET, "Pat")).error).toBe("Could not start masquerade.");

    const missing = deps(storage, {
      invoke: vi.fn(async () => ({ data: null, error: null })),
    });
    expect((await beginMasquerade(missing, TARGET, "")).error).toBe("Could not start masquerade.");
    expect(readStash(storage)).toBeNull();
  });

  it("clears a written stash when the session swap fails", async () => {
    const storage = memoryStorage();
    const named = deps(storage, {
      verifyOtp: vi.fn(async () => ({ error: { message: "expired" } })),
    });
    expect((await beginMasquerade(named, TARGET, "Pat")).error).toBe("expired");
    expect(readStash(storage)).toBeNull();

    const blank = deps(storage, {
      verifyOtp: vi.fn(async () => ({ error: { message: "" } })),
    });
    expect((await beginMasquerade(blank, TARGET, "Pat")).error).toBe(
      "Could not switch into that account.",
    );
    expect(readStash(storage)).toBeNull();
  });

  it("clears a partial stash when the session lookup throws", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    const client = deps(storage, {
      getSession: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    expect((await beginMasquerade(client, TARGET, "Pat")).error).toBe("Could not start masquerade.");
    expect(readStash(storage)).toBeNull();
  });
});

describe("endMasquerade and sign-out", () => {
  it("restores the stashed admin session and then closes the audit row", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    const otpKey = `khadayata_admin_otp_verified:${ADMIN}`;
    sessionStorage.setItem(otpKey, "true");
    const client = deps(storage);
    expect(await endMasquerade(client)).toEqual({ error: null });
    expect(client.setSession).toHaveBeenCalledWith({
      access_token: ACCESS,
      refresh_token: REFRESH,
    });
    expect(client.invoke).toHaveBeenCalledWith({ action: "stop", masquerade_id: MASQ });
    expect(readStash(storage)).toBeNull();
    expect(sessionStorage.getItem(otpKey)).toBe("true");
  });

  it("keeps the stash when there is nothing to restore or the admin session cannot be set", async () => {
    const storage = memoryStorage();
    const client = deps(storage);
    expect(await endMasquerade(client)).toEqual({ error: "No masquerade session to restore." });
    expect(client.setSession).not.toHaveBeenCalled();

    writeStash(storage, stash());
    const named = deps(storage, {
      setSession: vi.fn(async () => ({ error: { message: "expired refresh" } })),
    });
    expect((await endMasquerade(named)).error).toBe("expired refresh");
    expect(readStash(storage)?.refreshToken).toBe(REFRESH);
    expect(named.invoke).not.toHaveBeenCalled();

    const blank = deps(storage, {
      setSession: vi.fn(async () => ({ error: { message: "" } })),
    });
    expect((await endMasquerade(blank)).error).toBe("Could not switch back to your admin account.");
    expect(readStash(storage)).not.toBeNull();
  });

  it("stays on the admin session when closing the audit row fails", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    const client = deps(storage, {
      invoke: vi.fn(async () => ({
        data: { error: "Could not record switch-back." },
        error: { message: "non-2xx" },
      })),
    });
    expect((await endMasquerade(client)).error).toBe("Could not record switch-back.");
    expect(readStash(storage)).toBeNull();

    writeStash(storage, stash());
    const network = deps(storage, {
      invoke: vi.fn(async () => ({ data: null, error: { message: "network" } })),
    });
    expect((await endMasquerade(network)).error).toBe("network");
    expect(readStash(storage)).toBeNull();
  });

  it("leaves the stash in place when restore throws", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    const client = deps(storage, {
      setSession: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    expect((await endMasquerade(client)).error).toBe("Could not switch back to your admin account.");
    expect(readStash(storage)?.accessToken).toBe(ACCESS);
  });

  it("sign-out discards the admin tokens instead of restoring them", () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    discardMasqueradeOnSignOut(storage);
    expect(readStash(storage)).toBeNull();
    clearStash(storage);
    expect(storage.getItem(MASQUERADE_STASH_KEY)).toBeNull();
  });
});

describe("abandonOpenMasquerade", () => {
  it("does nothing for a non-admin or while a masquerade is active", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    const client = deps(storage);
    expect(await abandonOpenMasquerade(client, false)).toEqual({ error: null });
    expect(client.getSession).not.toHaveBeenCalled();
    expect(readStash(storage)).not.toBeNull();

    const acting = deps(storage, {
      getSession: vi.fn(async () => ({ userId: TARGET, accessToken: "t", refreshToken: "r" })),
    });
    expect(await abandonOpenMasquerade(acting, true)).toEqual({ error: null });
    expect(acting.invoke).not.toHaveBeenCalled();
    expect(readStash(storage)?.targetUserId).toBe(TARGET);
  });

  it("closes open rows for an admin who is not currently masquerading", async () => {
    const storage = memoryStorage();
    writeStash(storage, stash());
    const client = deps(storage, {
      invoke: vi.fn(async () => ({ data: { ok: true }, error: null })),
    });
    expect(await abandonOpenMasquerade(client, true)).toEqual({ error: null });
    expect(readStash(storage)).toBeNull();
    expect(client.invoke).toHaveBeenCalledWith({ action: "abandon" });
  });

  it("skips the request when there is no admin session and surfaces close failures", async () => {
    const storage = memoryStorage();
    const signedOut = deps(storage, {
      getSession: vi.fn(async () => ({ userId: null, accessToken: null, refreshToken: null })),
    });
    expect(await abandonOpenMasquerade(signedOut, true)).toEqual({ error: null });
    expect(signedOut.invoke).not.toHaveBeenCalled();

    const failed = deps(storage, {
      invoke: vi.fn(async () => ({ data: null, error: { message: "network" } })),
    });
    expect((await abandonOpenMasquerade(failed, true)).error).toBe("network");

    const body = deps(storage, {
      invoke: vi.fn(async () => ({ data: { error: "denied" }, error: null })),
    });
    expect((await abandonOpenMasquerade(body, true)).error).toBe("denied");

    const thrown = deps(storage, {
      getSession: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    expect((await abandonOpenMasquerade(thrown, true)).error).toBe("Could not close open masquerade sessions.");
  });
});
