import { describe, it, expect, vi } from "vitest";
import {
  handleGenerateGlobalId,
  type GenerateGlobalIdDeps,
} from "../../../supabase/functions/generate-global-id/handler.ts";

function makeReq(
  method = "POST",
  body?: unknown,
  headers: Record<string, string> = { Authorization: "Bearer jwt" },
) {
  return new Request("https://example.test/generate-global-id", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeDeps(overrides: {
  env?: Record<string, string | undefined>;
  getUser?: () => Promise<unknown>;
  from?: (table: string) => unknown;
  rpc?: (name: string) => Promise<unknown>;
} = {}): GenerateGlobalIdDeps {
  const envMap: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-key",
    SUPABASE_ANON_KEY: "anon-key",
    ...overrides.env,
  };

  const defaultFrom = (table: string) => {
    if (table === "members") {
      return {
        select: () => ({
          eq: () => ({
            single: vi.fn().mockResolvedValue({
              data: { id: "m-1", global_id: null, chapter_id: "ch-1", user_id: "u-1" },
              error: null,
            }),
          }),
        }),
        update: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
      };
    }
    if (table === "chapters") {
      return {
        select: () => ({
          eq: () => ({
            single: vi.fn().mockResolvedValue({
              data: { countries: { iso2: "IN" }, states: { code: "GJ" }, cities: { code: "Ahmedabad" } },
            }),
          }),
        }),
      };
    }
    if (table === "city_codes") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              ilike: () => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: { city_code: "AHM" } }),
              }),
            }),
          }),
        }),
      };
    }
    return {};
  };

  const userClient = {
    auth: {
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } }, error: null }),
    },
  };

  const adminClient = {
    from: overrides.from ?? vi.fn(defaultFrom),
    rpc: overrides.rpc ?? vi.fn(async (name: string) => {
      if (name === "has_role") return { data: true };
      return { data: "KHDINGJAHM25000001Z", error: null };
    }),
  };

  let calls = 0;
  return {
    env: (k) => envMap[k],
    createClient: vi.fn(() => {
      calls++;
      return calls === 1 ? userClient : adminClient;
    }),
  };
}

describe("generate-global-id handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleGenerateGlobalId(makeReq("OPTIONS"), makeDeps());
    expect(res.status).toBe(200);
  });

  it("returns 401 when Authorization header is missing", async () => {
    const res = await handleGenerateGlobalId(makeReq("POST", { member_id: "m-1" }, {}), makeDeps());
    expect(res.status).toBe(401);
  });

  it("returns 401 when user auth fails", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        env: { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined, SUPABASE_ANON_KEY: undefined },
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "bad" } }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 400 when member_id is missing", async () => {
    const res = await handleGenerateGlobalId(makeReq("POST", {}), makeDeps());
    expect(res.status).toBe(400);
  });

  it("returns 404 when member is not found", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({ eq: () => ({ single: vi.fn().mockResolvedValue({ data: null, error: null }) }) }),
        }),
      }),
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when caller is not member owner and not Global Admin", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: "m-1", global_id: null, chapter_id: "ch-1", user_id: "other-user" },
                error: null,
              }),
            }),
          }),
        }),
        rpc: vi.fn().mockResolvedValue({ data: false }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("returns existing global_id when already assigned (also covers admin generating for another user)", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: "m-1", global_id: "KHD-INGJAHM-25-000001-Z", chapter_id: "ch-1", user_id: "other-user" },
                error: null,
              }),
            }),
          }),
        }),
        rpc: vi.fn().mockResolvedValue({ data: true }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ global_id: "KHD-INGJAHM-25-000001-Z", message: "Already assigned" });
  });

  it("returns 400 when member has no chapter_id", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({
            eq: () => ({
              single: vi.fn().mockResolvedValue({
                data: { id: "m-1", global_id: null, chapter_id: null, user_id: "u-1" },
                error: null,
              }),
            }),
          }),
        }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 when chapter record is missing", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return {
              select: () => ({
                eq: () => ({
                  single: vi.fn().mockResolvedValue({
                    data: { id: "m-1", global_id: null, chapter_id: "ch-1", user_id: "u-1" },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return { select: () => ({ eq: () => ({ single: vi.fn().mockResolvedValue({ data: null }) }) }) };
        }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 CHGEO when chapter location data is incomplete", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return {
              select: () => ({
                eq: () => ({
                  single: vi.fn().mockResolvedValue({
                    data: { id: "m-1", global_id: null, chapter_id: "ch-1", user_id: "u-1" },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                single: vi.fn().mockResolvedValue({ data: { countries: null, states: null, cities: null } }),
              }),
            }),
          };
        }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 500 when generate_global_id RPC fails (and covers city code fallback)", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return {
              select: () => ({
                eq: () => ({
                  single: vi.fn().mockResolvedValue({
                    data: { id: "m-1", global_id: null, chapter_id: "ch-1", user_id: "u-1" },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "chapters") {
            return {
              select: () => ({
                eq: () => ({
                  single: vi.fn().mockResolvedValue({
                    data: { countries: { iso2: "IN" }, states: { code: "GJ" }, cities: { code: "Surat" } },
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  ilike: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }),
                }),
              }),
            }),
          };
        }),
        rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "rpc boom" } }),
      }),
    );
    expect(res.status).toBe(500);
  });

  it("returns 500 when updating member fails", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return {
              select: () => ({
                eq: () => ({
                  single: vi.fn().mockResolvedValue({
                    data: { id: "m-1", global_id: null, chapter_id: "ch-1", user_id: "u-1" },
                    error: null,
                  }),
                }),
              }),
              update: () => ({ eq: vi.fn().mockResolvedValue({ error: { message: "upd fail" } }) }),
            };
          }
          if (table === "chapters") {
            return {
              select: () => ({
                eq: () => ({
                  single: vi.fn().mockResolvedValue({
                    data: { countries: { iso2: "IN" }, states: { code: "GJ" }, cities: { code: "Ahmedabad" } },
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  ilike: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { city_code: "AHM" } }) }),
                }),
              }),
            }),
          };
        }),
      }),
    );
    expect(res.status).toBe(500);
  });

  it("generates and formats global_id successfully", async () => {
    const res = await handleGenerateGlobalId(makeReq("POST", { member_id: "m-1" }), makeDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      global_id: "KHD-INGJAHM-25-000001-Z",
      raw: "KHDINGJAHM25000001Z",
    });
  });

  it("returns 500 on unhandled exception", async () => {
    const res = await handleGenerateGlobalId(
      makeReq("POST", { member_id: "m-1" }),
      makeDeps({ getUser: vi.fn().mockRejectedValue(new Error("crash")) }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "crash" });
  });
});
