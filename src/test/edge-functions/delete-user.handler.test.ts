import { describe, it, expect, vi } from "vitest";
import {
  handleDeleteUser,
  type DeleteUserDeps,
} from "../../../supabase/functions/delete-user/handler.ts";

function makeReq(
  method = "POST",
  body?: unknown,
  headers: Record<string, string> = { Authorization: "Bearer jwt" },
) {
  return new Request("https://example.test/delete-user", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeDeps(overrides: {
  env?: Record<string, string | undefined>;
  getUser?: () => Promise<unknown>;
  getUserById?: () => Promise<unknown>;
  deleteUser?: () => Promise<unknown>;
  rpc?: () => Promise<unknown>;
  from?: () => unknown;
} = {}): DeleteUserDeps {
  const envMap: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-key",
    SUPABASE_ANON_KEY: "anon-key",
    ...overrides.env,
  };

  let memberCalls = 0;
  const defaultFrom = () => {
    memberCalls++;
    if (memberCalls === 1) {
      return {
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-admin" } }) }) }),
      };
    }
    return {
      select: () => ({
        eq: () => ({
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-target", user_id: "u-target" }, error: null }),
        }),
      }),
    };
  };

  const adminClient = {
    auth: {
      admin: {
        getUserById: overrides.getUserById ?? vi.fn().mockResolvedValue({ data: { user: { id: "u-admin" } } }),
        deleteUser: overrides.deleteUser ?? vi.fn().mockResolvedValue({ error: null }),
      },
    },
    from: overrides.from ?? vi.fn(defaultFrom),
    rpc: overrides.rpc ?? vi.fn().mockResolvedValue({ data: true }),
  };

  const authClient = {
    auth: {
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({ data: { user: { id: "u-admin" } }, error: null }),
    },
  };

  let callCount = 0;
  return {
    env: (k) => envMap[k],
    createClient: vi.fn(() => {
      callCount++;
      return callCount === 1 ? adminClient : authClient;
    }),
  };
}

describe("delete-user handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleDeleteUser(makeReq("OPTIONS"), makeDeps());
    expect(res.status).toBe(200);
  });

  it("returns 401 when Authorization header is missing", async () => {
    const res = await handleDeleteUser(makeReq("POST", { user_id: "u-2" }, {}), makeDeps());
    expect(res.status).toBe(401);
  });

  it("returns 401 when caller is not authenticated", async () => {
    const res = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({
        env: { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined, SUPABASE_ANON_KEY: undefined },
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "bad" } }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 400 when user_id is missing", async () => {
    const res = await handleDeleteUser(makeReq("POST", {}), makeDeps());
    expect(res.status).toBe(400);
  });

  it("returns 404 when adminUser is not found", async () => {
    const res = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({ getUserById: vi.fn().mockResolvedValue({ data: { user: null } }) }),
    );
    expect(res.status).toBe(404);
  });

  it("returns 404 when caller member profile is not found", async () => {
    const res = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
        }),
      }),
    );
    expect(res.status).toBe(404);
  });

  it("returns 404 when target member is not found", async () => {
    let calls = 0;
    const res = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({
        from: vi.fn(() => {
          calls++;
          if (calls === 1) {
            return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m1" } }) }) }) };
          }
          return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) }) }) };
        }),
      }),
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when caller is not Global Admin", async () => {
    const res = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({ rpc: vi.fn().mockResolvedValue({ data: false }) }),
    );
    expect(res.status).toBe(403);
  });

  it("returns 400 when deleteUser fails", async () => {
    const res = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({ deleteUser: vi.fn().mockResolvedValue({ error: { message: "cannot delete" } }) }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 200 when user is deleted successfully", async () => {
    const res = await handleDeleteUser(makeReq("POST", { user_id: "u-2" }), makeDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message: "User deleted successfully" });
  });

  it("returns 500 for Error and non-Error thrown exceptions", async () => {
    const res1 = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({ getUser: vi.fn().mockRejectedValue(new Error("boom")) }),
    );
    expect(res1.status).toBe(500);
    expect(await res1.json()).toEqual({ error: "boom" });

    const res2 = await handleDeleteUser(
      makeReq("POST", { user_id: "u-2" }),
      makeDeps({ getUser: vi.fn().mockRejectedValue("non-error") }),
    );
    expect(res2.status).toBe(500);
    expect(await res2.json()).toEqual({ error: "Unknown error" });
  });
});
