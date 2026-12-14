import { describe, it, expect, vi } from "vitest";
import {
  handleSendResetEmail,
  type SendResetEmailDeps,
} from "../../../supabase/functions/send-reset-email/handler";

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "srv-key",
    PUBLIC_SITE_URL: "https://khadayataonline.com",
    ...overrides,
  };
  return (key: string) => base[key];
}

function makeReq(body: unknown, opts: { method?: string; headers?: Record<string, string> } = {}) {
  return new Request("https://proj.supabase.co/functions/v1/send-reset-email", {
    method: opts.method ?? "POST",
    headers: {
      "Content-Type": "application/json",
      ...opts.headers,
    },
    body: opts.method === "OPTIONS" ? undefined : JSON.stringify(body),
  });
}

function makeAdminClient(opts: {
  linkData?: Record<string, unknown> | null;
  linkErr?: { message: string } | null;
  member?: { first_name?: string; last_name?: string } | null;
} = {}) {
  return {
    auth: {
      admin: {
        generateLink: vi.fn().mockResolvedValue({
          data: opts.linkData ?? null,
          error: opts.linkErr ?? null,
        }),
      },
    },
    from: vi.fn().mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: opts.member ?? null }),
        }),
      }),
    }),
  };
}

describe("send-reset-email handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleSendResetEmail(
      new Request("https://x", { method: "OPTIONS" }),
      { env: makeEnv(), createClient: vi.fn() },
    );
    expect(res.status).toBe(200);
  });

  it("returns 400 when email is missing or blank", async () => {
    const res = await handleSendResetEmail(
      makeReq({ email: "   " }),
      { env: makeEnv({ SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined }), createClient: vi.fn() },
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Email is required");
  });

  it("returns 200 success when user is not found (anti-enumeration)", async () => {
    const client = makeAdminClient({ linkErr: { message: "User not found" } });
    const res = await handleSendResetEmail(
      makeReq({ email: "ghost@example.com" }),
      { env: makeEnv(), createClient: () => client },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it("returns 200 already_confirmed when signup user is already registered", async () => {
    const client = makeAdminClient({
      linkErr: { message: "A user with this email address has already been registered" },
    });
    const res = await handleSendResetEmail(
      makeReq({ email: "done@example.com", type: "signup" }),
      { env: makeEnv(), createClient: () => client },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, already_confirmed: true });
  });

  it("returns 500 on unexpected generateLink error", async () => {
    const client = makeAdminClient({ linkErr: { message: "rate limit exceeded" } });
    const res = await handleSendResetEmail(
      makeReq({ email: "u@example.com" }),
      { env: makeEnv(), createClient: () => client },
    );
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("rate limit exceeded");
  });

  it("returns 500 when generateLink returns neither action_link nor hashed_token", async () => {
    const client = makeAdminClient({ linkData: { properties: {} } });
    const res = await handleSendResetEmail(
      makeReq({ email: "u@example.com" }),
      { env: makeEnv(), createClient: () => client },
    );
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Failed to generate link");
  });

  it("sends recovery email with member name lookup and succeeds", async () => {
    const client = makeAdminClient({
      linkData: {
        user: { id: "u-1", user_metadata: { first_name: "Meta" } },
        properties: { hashed_token: "tok123" },
      },
      member: { first_name: "Rohan", last_name: "Shah" },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));

    const res = await handleSendResetEmail(
      makeReq({ email: "Rohan@Example.com", redirect_origin: "https://khadayataonline.com" }),
      {
        env: makeEnv(),
        createClient: () => client,
        fetch: fetchMock as unknown as typeof fetch,
      } as SendResetEmailDeps,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const [, init] = fetchMock.mock.calls[0];
    const sentBody = JSON.parse(init.body);
    expect(sentBody.template).toBe("password_reset");
    expect(sentBody.vars.name).toBe("Rohan");
    expect(sentBody.vars.reset_url).toContain("token_hash=tok123");
  });

  it("sends signup verification email without userId and handles 502 from send-email", async () => {
    const client = makeAdminClient({
      linkData: {
        properties: { action_link: "https://khadayataonline.com/verify" },
      },
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: () => Promise.reject(new Error("stream err")),
    });

    const res = await handleSendResetEmail(
      makeReq(
        { email: "new@example.com", type: "signup" },
        { headers: { origin: "http://localhost:5173" } },
      ),
      {
        env: makeEnv(),
        createClient: () => client,
        fetch: fetchMock as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error).toBe("Email send failed");
    expect(json.details).toBe("Unknown error");
  });

  it("aborts slow send-email fetch and catches exception as 500", async () => {
    const client = makeAdminClient({
      linkData: {
        properties: { hashed_token: "tok-slow" },
      },
    });
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });

    const res = await handleSendResetEmail(
      makeReq({ email: "slow@example.com" }),
      {
        env: makeEnv(),
        createClient: () => client,
        fetch: fetchMock as unknown as typeof fetch,
        timeoutMs: 1,
      },
    );
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("aborted");
  });
});
