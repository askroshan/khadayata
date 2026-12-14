import { describe, it, expect, vi } from "vitest";
import {
  handleSendSms,
  type SendSmsDeps,
} from "../../../supabase/functions/send-sms/handler";

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "srv-key",
    SUPABASE_ANON_KEY: "anon-key",
    EASIFY_API_TOKEN: "easify-tok",
    ...overrides,
  };
  return (key: string) => base[key];
}

function makeReq(body: unknown, opts: { method?: string; headers?: Record<string, string> } = {}) {
  return new Request("https://proj.supabase.co/functions/v1/send-sms", {
    method: opts.method ?? "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer user-jwt",
      ...opts.headers,
    },
    body: opts.method === "OPTIONS" ? undefined : JSON.stringify(body),
  });
}

function makeClients(opts: {
  user?: { id: string } | null;
  authError?: { message: string } | null;
  isAdmin?: boolean;
  senderMember?: { id: string } | null;
} = {}) {
  const insertMock = vi.fn().mockResolvedValue({ error: null });
  const userClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: opts.user === undefined ? { id: "u-1" } : opts.user },
        error: opts.authError ?? null,
      }),
    },
  };
  const adminClient = {
    rpc: vi.fn().mockResolvedValue({ data: opts.isAdmin ?? true }),
    from: vi.fn().mockImplementation((table: string) => {
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: opts.senderMember === undefined ? { id: "m-1" } : opts.senderMember,
              }),
            }),
          }),
        };
      }
      return { insert: insertMock };
    }),
  };
  let calls = 0;
  const createClient = vi.fn().mockImplementation(() => {
    calls++;
    return calls === 1 ? userClient : adminClient;
  });
  return { createClient, insertMock };
}

describe("send-sms handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleSendSms(
      new Request("https://x", { method: "OPTIONS" }),
      { env: makeEnv(), createClient: vi.fn() },
    );
    expect(res.status).toBe(200);
  });

  it("returns 401 when Authorization header is missing", async () => {
    const res = await handleSendSms(
      new Request("https://x", { method: "POST", body: "{}" }),
      { env: makeEnv(), createClient: vi.fn() },
    );
    expect(res.status).toBe(401);
  });

  it("returns 500 when EASIFY_API_TOKEN is missing", async () => {
    const res = await handleSendSms(makeReq({ to: "+15551234567", body: "hi" }), {
      env: makeEnv({
        EASIFY_API_TOKEN: undefined,
        SUPABASE_URL: undefined,
        SUPABASE_SERVICE_ROLE_KEY: undefined,
        SUPABASE_ANON_KEY: undefined,
      }),
      createClient: vi.fn(),
    });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("EASIFY_API_TOKEN");
  });

  it("returns 401 when auth.getUser fails", async () => {
    const { createClient } = makeClients({ user: null, authError: { message: "bad" } });
    const res = await handleSendSms(makeReq({ to: "+1555", body: "hi" }), {
      env: makeEnv(),
      createClient,
    });
    expect(res.status).toBe(401);
  });

  it("returns 403 when caller is not Global Admin", async () => {
    const { createClient } = makeClients({ isAdmin: false });
    const res = await handleSendSms(makeReq({ to: "+1555", body: "hi" }), {
      env: makeEnv(),
      createClient,
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("Global Admin only");
  });

  it("returns 400 when to or body is missing", async () => {
    const { createClient } = makeClients();
    const res = await handleSendSms(makeReq({ to: "+1555" }), {
      env: makeEnv(),
      createClient,
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("to and body are required");
  });

  it("sends SMS and logs sent record on success", async () => {
    const { createClient, insertMock } = makeClients();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "sid-123" }), { status: 200 }),
    );

    const res = await handleSendSms(
      makeReq({
        to: "+15551234567",
        body: "Hello",
        recipient_member_id: "m-2",
        country_code: "91",
      }),
      {
        env: makeEnv({ EASIFY_FROM_NUMBER: "+19998887777" }),
        createClient,
        fetch: fetchMock as unknown as typeof fetch,
      } as SendSmsDeps,
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, result: { id: "sid-123" } });
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient_phone: "+15551234567",
        recipient_member_id: "m-2",
        status: "sent",
        provider_sid: "sid-123",
        sent_by: "m-1",
      }),
    );
  });

  it("logs failed record and returns 502 when Easify responds non-ok", async () => {
    const { createClient, insertMock } = makeClients({ senderMember: null });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message_id: "mid-1", err: "bad number" }), { status: 400 }),
    );

    const res = await handleSendSms(
      makeReq({ to: "5551234567", body: "Hello" }),
      {
        env: makeEnv(),
        createClient,
        fetch: fetchMock as unknown as typeof fetch,
      },
    );

    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Easify error");
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        provider_sid: "mid-1",
        sent_by: null,
        sent_at: null,
      }),
    );
  });

  it("handles null provider_sid when Easify returns neither id nor message_id", async () => {
    const { createClient, insertMock } = makeClients();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );

    const res = await handleSendSms(
      makeReq({ to: "5551234567", body: "Hello" }),
      {
        env: makeEnv(),
        createClient,
        fetch: fetchMock as unknown as typeof fetch,
      },
    );

    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ provider_sid: null }),
    );
  });

  it("aborts on timeout and returns 500", async () => {
    const { createClient } = makeClients();
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("sms timeout")));
      });
    });

    const res = await handleSendSms(
      makeReq({ to: "5551234567", body: "Hello" }),
      {
        env: makeEnv(),
        createClient,
        fetch: fetchMock as unknown as typeof fetch,
        timeoutMs: 1,
      },
    );

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("sms timeout");
  });
});
