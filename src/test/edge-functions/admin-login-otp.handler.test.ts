import { describe, it, expect, vi } from "vitest";
import {
  handleAdminLoginOtp,
  sha256Hex,
  generateSixDigitOtp,
  type AdminLoginOtpDeps,
} from "../../../supabase/functions/admin-login-otp/handler.ts";

function makeReq(
  method = "POST",
  body?: unknown,
  headers: Record<string, string> = { Authorization: "Bearer test-token" },
) {
  return new Request("https://example.test/admin-login-otp", {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

function makeDeps(overrides: {
  env?: Record<string, string | undefined>;
  getUser?: () => Promise<unknown>;
  rpc?: () => Promise<unknown>;
  from?: (table: string) => unknown;
  sendEmail?: AdminLoginOtpDeps["sendEmail"];
  now?: () => number;
  generateOtp?: () => string;
} = {}): AdminLoginOtpDeps {
  const envMap: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    ACUMBAMAIL_AUTH_TOKEN: "acumba-token",
    EMAILIT_API_KEY: "emailit-key",
    ...overrides.env,
  };

  const client = {
    auth: {
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({
        data: { user: { id: "u-1", email: "admin@example.com", user_metadata: {} } },
        error: null,
      }),
    },
    rpc: overrides.rpc ?? vi.fn().mockResolvedValue({ data: true, error: null }),
    from: overrides.from ?? vi.fn(),
  };

  return {
    env: (k) => envMap[k],
    createClient: vi.fn(() => client),
    sendEmail: overrides.sendEmail ?? vi.fn(),
    now: overrides.now,
    generateOtp: overrides.generateOtp,
  };
}

describe("admin-login-otp handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleAdminLoginOtp(makeReq("OPTIONS"), makeDeps());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("rejects missing or empty authorization token", async () => {
    const res = await handleAdminLoginOtp(makeReq("POST", {}, {}), makeDeps());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Missing authorization token" });
  });

  it("rejects invalid or expired session", async () => {
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        env: { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined },
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "bad" } }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 500 when has_role rpc fails", async () => {
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({ rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "db err" } }) }),
    );
    expect(res.status).toBe(500);
  });

  it("returns required=false when caller is not Global Admin", async () => {
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({ rpc: vi.fn().mockResolvedValue({ data: false, error: null }) }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ required: false, verified: true });
  });

  it("returns 400 for unsupported action (and handles invalid JSON body)", async () => {
    const res = await handleAdminLoginOtp(makeReq("POST", "not-json"), makeDeps());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Unsupported action" });
  });

  it("send: returns 400 when admin has no email", async () => {
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1", email: null } }, error: null }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("send: returns 500 when inserting OTP fails", async () => {
    const from = vi.fn().mockReturnValue({
      delete: () => ({ eq: () => ({ is: vi.fn().mockResolvedValue({ error: null }) }) }),
      insert: vi.fn().mockResolvedValue({ error: { message: "insert failed" } }),
    });
    const res = await handleAdminLoginOtp(makeReq("POST", { action: "send" }), makeDeps({ from }));
    expect(res.status).toBe(500);
  });

  it("send: bypasses OTP in local dev when no email provider keys are set", async () => {
    const from = vi.fn((table: string) => {
      if (table === "admin_login_otps") {
        return {
          delete: () => ({ eq: () => ({ is: vi.fn().mockResolvedValue({ error: null }) }) }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { first_name: "Roshan", last_name: "Shah" } }) }) }),
      };
    });

    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        env: {
          SUPABASE_URL: "http://127.0.0.1:54321",
          ACUMBAMAIL_AUTH_TOKEN: undefined,
          EMAILIT_API_KEY: undefined,
        },
        from,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ required: false, verified: true, local_dev_bypass: true });
  });

  it("send: returns 500 in production when no email provider keys are set", async () => {
    const from = vi.fn((table: string) => {
      if (table === "admin_login_otps") {
        return {
          delete: () => ({ eq: () => ({ is: vi.fn().mockResolvedValue({ error: null }) }) }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
      };
    });

    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        env: {
          SUPABASE_URL: "https://prod.supabase.co",
          ACUMBAMAIL_AUTH_TOKEN: "",
          EMAILIT_API_KEY: "",
        },
        from,
      }),
    );
    expect(res.status).toBe(500);
  });

  it("send: returns 502 when email delivery fails (with details and with error)", async () => {
    const from = vi.fn((table: string) => {
      if (table === "admin_login_otps") {
        return {
          delete: () => ({ eq: () => ({ is: vi.fn().mockResolvedValue({ error: null }) }) }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
      };
    });

    const res1 = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        from,
        sendEmail: vi.fn().mockResolvedValue({ ok: false, status: 500, details: { msg: "boom" } }),
      }),
    );
    expect(res1.status).toBe(502);

    const res2 = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        from,
        sendEmail: vi.fn().mockResolvedValue({ ok: false, status: 503, error: "timeout" }),
      }),
    );
    expect(res2.status).toBe(502);
  });

  it("send: succeeds and returns provider info", async () => {
    const from = vi.fn((table: string) => {
      if (table === "admin_login_otps") {
        return {
          delete: () => ({ eq: () => ({ is: vi.fn().mockResolvedValue({ error: null }) }) }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { first_name: "A", last_name: "B" } }) }) }),
      };
    });

    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({
        from,
        generateOtp: () => "123456",
        sendEmail: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          provider: "acumbamail",
          fallbackUsed: false,
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      required: true,
      sent: true,
      email: "admin@example.com",
      provider: "acumbamail",
      fallback_used: false,
    });
  });

  it("verify: rejects non-6-digit or missing code", async () => {
    const res1 = await handleAdminLoginOtp(makeReq("POST", { action: "verify", code: "12" }), makeDeps());
    expect(res1.status).toBe(400);
    const res2 = await handleAdminLoginOtp(makeReq("POST", { action: "verify" }), makeDeps());
    expect(res2.status).toBe(400);
  });

  it("verify: returns 400 when no active challenge found", async () => {
    const from = vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          is: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
    });
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "verify", code: "123456" }),
      makeDeps({ from }),
    );
    expect(res.status).toBe(400);
  });

  it("verify: returns 429 when max attempts exceeded", async () => {
    const from = vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          is: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: "c1", code_hash: "x", expires_at: "2099-01-01T00:00:00Z", attempts: 5 },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    });
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "verify", code: "123456" }),
      makeDeps({ from }),
    );
    expect(res.status).toBe(429);
  });

  it("verify: returns 400 when challenge is expired", async () => {
    const from = vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          is: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: "c1", code_hash: "x", expires_at: "2000-01-01T00:00:00Z", attempts: 0 },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    });
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "verify", code: "123456" }),
      makeDeps({ from }),
    );
    expect(res.status).toBe(400);
  });

  it("verify: increments attempts and returns 400 on wrong code", async () => {
    const updateEq = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          is: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: "c1", code_hash: "wrong-hash", expires_at: "2099-01-01T00:00:00Z", attempts: 1 },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
      update: () => ({ eq: updateEq }),
    });
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "verify", code: "123456" }),
      makeDeps({ from }),
    );
    expect(res.status).toBe(400);
    expect(updateEq).toHaveBeenCalledWith("id", "c1");
  });

  it("verify: marks verified and returns 200 on matching code", async () => {
    const validHash = await sha256Hex("u-1:654321");
    const updateEq = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          is: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: "c1", code_hash: validHash, expires_at: "2099-01-01T00:00:00Z", attempts: 0 },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
      update: () => ({ eq: updateEq }),
    });
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "verify", code: "654321" }),
      makeDeps({ from }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ required: true, verified: true });
  });

  it("catches unexpected errors and returns 500", async () => {
    const res = await handleAdminLoginOtp(
      makeReq("POST", { action: "send" }),
      makeDeps({ getUser: vi.fn().mockRejectedValue(new Error("boom")) }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error" });
  });

  it("generateSixDigitOtp returns a 6-digit string", () => {
    expect(generateSixDigitOtp()).toMatch(/^\d{6}$/);
  });
});
