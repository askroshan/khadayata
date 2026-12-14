import { describe, it, expect, vi } from "vitest";
import {
  handleSendWhatsapp,
  type SendWhatsappDeps,
} from "../../../supabase/functions/send-whatsapp/handler";

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    SUPABASE_ANON_KEY: "anon-key",
    WHATSAPP_ACCESS_TOKEN: "wa-token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-123",
    ...overrides,
  };
  return (key: string) => base[key];
}

function makeClients(opts: {
  user?: { id: string } | null;
  authError?: Error | null;
  isAdmin?: boolean;
  template?: Record<string, unknown> | null;
  tplError?: Error | null;
} = {}) {
  const insertMock = vi.fn().mockResolvedValue({ data: null, error: null });
  const userClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: opts.user === undefined ? { id: "admin-1" } : opts.user },
        error: opts.authError ?? null,
      }),
    },
  };
  const adminClient = {
    rpc: vi.fn().mockResolvedValue({
      data: opts.isAdmin === undefined ? true : opts.isAdmin,
    }),
    from: vi.fn((table: string) => {
      if (table === "whatsapp_templates") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data:
                  opts.template === undefined
                    ? {
                        id: "tpl-1",
                        name: "welcome_msg",
                        language: "en",
                        header_text: null,
                      }
                    : opts.template,
                error: opts.tplError ?? null,
              }),
            }),
          }),
        };
      }
      if (table === "whatsapp_messages") {
        return { insert: insertMock };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  };

  let callCount = 0;
  const createClient = vi.fn(() => {
    callCount++;
    return callCount === 1 ? userClient : adminClient;
  });

  return { createClient, userClient, adminClient, insertMock };
}

function makeReq(
  body: unknown = { template_id: "tpl-1", recipient_phone: "+1 (555) 123-4567" },
  headers: Record<string, string> = { Authorization: "Bearer user-jwt" },
  method = "POST",
) {
  return new Request("https://example.supabase.co/functions/v1/send-whatsapp", {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: method === "OPTIONS" ? undefined : JSON.stringify(body),
  });
}

describe("send-whatsapp handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleSendWhatsapp(makeReq(undefined, {}, "OPTIONS"), {
      env: makeEnv(),
      createClient: vi.fn(),
      fetch: vi.fn(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns 401 when Authorization header is missing", async () => {
    const res = await handleSendWhatsapp(makeReq(undefined, {}), {
      env: makeEnv(),
      createClient: vi.fn(),
      fetch: vi.fn(),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns 500 when WhatsApp secrets are missing", async () => {
    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv({ WHATSAPP_ACCESS_TOKEN: undefined }),
      createClient: vi.fn(),
      fetch: vi.fn(),
    });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("WhatsApp API not configured");
  });

  it("returns 401 when auth.getUser fails or returns no user", async () => {
    const { createClient } = makeClients({
      user: null,
      authError: new Error("invalid jwt"),
    });
    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv(),
      createClient,
      fetch: vi.fn(),
    });
    expect(res.status).toBe(401);
  });

  it("returns 403 when user is not Global Admin", async () => {
    const { createClient } = makeClients({ isAdmin: false });
    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv(),
      createClient,
      fetch: vi.fn(),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden: Admin only" });
  });

  it("returns 400 when template_id or recipient_phone is missing", async () => {
    const { createClient } = makeClients();
    const res = await handleSendWhatsapp(
      makeReq({ template_id: "tpl-1" }),
      {
        env: makeEnv(),
        createClient,
        fetch: vi.fn(),
      },
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "template_id and recipient_phone required",
    });
  });

  it("returns 404 when template is not found", async () => {
    const { createClient } = makeClients({ template: null });
    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv(),
      createClient,
      fetch: vi.fn(),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Template not found" });
  });

  it("sends template without parameters and logs success with default clock", async () => {
    const { createClient, insertMock } = makeClients();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), {
        status: 200,
      }),
    );

    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv(),
      createClient,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message_id: "wamid.1" });
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.to).toBe("15551234567");
    expect(sentBody.template.components).toBeUndefined();
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient_member_id: null,
        status: "sent",
        meta_message_id: "wamid.1",
        error: null,
      }),
    );
  });

  it("sends template with header_text and body parameters", async () => {
    const { createClient, insertMock } = makeClients({
      template: {
        id: "tpl-2",
        name: "event_invite",
        language: "en_US",
        header_text: "Hello {{1}}",
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ messages: [{ id: "wamid.2" }] }), {
        status: 200,
      }),
    );
    const fixedNow = () => new Date("2026-06-01T12:00:00.000Z");

    const res = await handleSendWhatsapp(
      makeReq({
        template_id: "tpl-2",
        recipient_phone: "+91 98765 43210",
        recipient_member_id: "mem-42",
        parameters: { name: "Asha", event: "Diwali" },
      }),
      {
        env: makeEnv(),
        createClient,
        fetch: fetchMock as unknown as typeof globalThis.fetch,
        now: fixedNow,
      },
    );

    expect(res.status).toBe(200);
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.template.components).toEqual([
      { type: "header", parameters: [{ type: "text", text: "Asha" }] },
      {
        type: "body",
        parameters: [
          { type: "text", text: "Asha" },
          { type: "text", text: "Diwali" },
        ],
      },
    ]);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient_member_id: "mem-42",
        sent_at: "2026-06-01T12:00:00.000Z",
      }),
    );
  });

  it("logs failure and returns 502 when Meta API returns error", async () => {
    const { createClient, insertMock } = makeClients();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Invalid phone" } }), {
        status: 400,
      }),
    );

    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv(),
      createClient,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    });

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: "Meta API error",
      details: { error: { message: "Invalid phone" } },
    });
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        meta_message_id: null,
        status: "failed",
        sent_at: null,
        error: JSON.stringify({ message: "Invalid phone" }),
      }),
    );
  });

  it("falls back to full metaResult when Meta error payload has no error property", async () => {
    const { createClient, insertMock } = makeClients();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "upstream down" }), {
        status: 503,
      }),
    );

    const res = await handleSendWhatsapp(makeReq(), {
      env: makeEnv(),
      createClient,
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    });

    expect(res.status).toBe(502);
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        error: JSON.stringify({ detail: "upstream down" }),
      }),
    );
  });

  it("returns 500 when an unexpected error is thrown", async () => {
    const deps: SendWhatsappDeps = {
      env: makeEnv(),
      createClient: () => {
        throw new Error("boom");
      },
      fetch: vi.fn(),
    };
    const res = await handleSendWhatsapp(makeReq(), deps);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "boom" });
  });
});
