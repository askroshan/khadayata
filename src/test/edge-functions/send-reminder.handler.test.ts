import { describe, it, expect, vi } from "vitest";
import {
  handleSendReminder,
  pickInviteeName,
  type SendReminderDeps,
} from "../../../supabase/functions/send-reminder/handler";

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "srv-key",
    ...overrides,
  };
  return (key: string) => base[key];
}

function makeReq(body: unknown, opts: { method?: string; headers?: Record<string, string> } = {}) {
  return new Request("https://proj.supabase.co/functions/v1/send-reminder", {
    method: opts.method ?? "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer valid-jwt",
      ...opts.headers,
    },
    body: opts.method === "OPTIONS" ? undefined : JSON.stringify(body),
  });
}

interface MockAdminConfig {
  callerUser?: { id: string } | null;
  callerErr?: { message: string } | null;
  callerMember?: { id: string; chapter_id: string | null } | null;
  roleRows?: Array<{ roles: { name: string } | null }> | null;
  pendingRows?: Array<{ id: string }> | null;
  pendingErr?: { message: string } | null;
  membersById?: Record<string, Record<string, unknown> | null>;
  throwOnMemberId?: string;
  authUsersById?: Record<string, { user: Record<string, unknown> | null; error: { message: string } | null }>;
  generateLinkImpl?: (opts: { type: string; email: string }) => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
}

function makeAdminClient(cfg: MockAdminConfig) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: cfg.callerUser === undefined ? { id: "u-admin" } : cfg.callerUser },
        error: cfg.callerErr ?? null,
      }),
      admin: {
        getUserById: vi.fn().mockImplementation(async (uid: string) => {
          const entry = cfg.authUsersById?.[uid];
          if (!entry) return { data: { user: null }, error: { message: "not found" } };
          return { data: { user: entry.user }, error: entry.error };
        }),
        generateLink: vi.fn().mockImplementation(async (opts: { type: string; email: string }) => {
          if (cfg.generateLinkImpl) return cfg.generateLinkImpl(opts);
          return { data: { properties: { action_link: `https://link/${opts.type}` } }, error: null };
        }),
      },
    },
    from: vi.fn().mockImplementation((table: string) => {
      if (table === "role_assignments") {
        return {
          select: () => ({
            eq: () => ({
              or: async () => ({
                data: cfg.roleRows === undefined ? [{ roles: { name: "Global Admin" } }] : cfg.roleRows,
              }),
            }),
          }),
        };
      }
      // members table
      return {
        select: (cols: string) => {
          if (cols === "id, chapter_id") {
            return {
              eq: () => ({
                maybeSingle: async () => ({
                  data: cfg.callerMember === undefined ? { id: "m-admin", chapter_id: "ch-1" } : cfg.callerMember,
                }),
              }),
            };
          }
          if (cols === "id") {
            const chain = {
              eq: () => chain,
              order: () => chain,
              limit: async () => ({
                data: cfg.pendingRows === undefined ? [] : cfg.pendingRows,
                error: cfg.pendingErr ?? null,
              }),
            };
            return chain;
          }
          return {
            eq: (_col: string, id: string) => ({
              maybeSingle: async () => {
                if (cfg.throwOnMemberId === id) {
                  throw new Error("db boom");
                }
                return { data: cfg.membersById?.[id] ?? null };
              },
            }),
          };
        },
      };
    }),
  };
}

describe("pickInviteeName", () => {
  it("prefers real member first_name, then authMeta, then fallback", () => {
    expect(pickInviteeName({ first_name: "Priya" })).toBe("Priya");
    expect(pickInviteeName({ first_name: "Pending" }, { first_name: "Asha" })).toBe("Asha");
    expect(pickInviteeName({ first_name: "Pending" }, { first_name: "Member" })).toBe("Pending");
    expect(pickInviteeName(null, { first_name: "Member" })).toBe("Member");
    expect(pickInviteeName(null, null)).toBe("Member");
  });
});

describe("send-reminder handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleSendReminder(
      new Request("https://x", { method: "OPTIONS" }),
      { env: makeEnv(), createClient: vi.fn() },
    );
    expect(res.status).toBe(200);
  });

  it("returns 401 when caller auth fails", async () => {
    const client = makeAdminClient({ callerUser: null, callerErr: { message: "bad jwt" } });
    const res = await handleSendReminder(
      new Request("https://x", { method: "POST", body: "{}" }),
      { env: makeEnv({ SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined }), createClient: () => client },
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 when caller has no member profile", async () => {
    const client = makeAdminClient({ callerMember: null });
    const res = await handleSendReminder(makeReq({}), { env: makeEnv(), createClient: () => client });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("no member profile");
  });

  it("returns 403 when caller lacks allowed roles", async () => {
    const client = makeAdminClient({ roleRows: [{ roles: null }, { roles: { name: "Member" } }] });
    const res = await handleSendReminder(makeReq({}), { env: makeEnv(), createClient: () => client });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Insufficient permissions");
  });

  it("returns 403 when roleRows is null", async () => {
    const client = makeAdminClient({ roleRows: null });
    const res = await handleSendReminder(makeReq({}), { env: makeEnv(), createClient: () => client });
    expect(res.status).toBe(403);
  });

  it("returns 403 when Chapter Admin has no chapter_id in send_to_all mode", async () => {
    const client = makeAdminClient({
      callerMember: { id: "m-ca", chapter_id: null },
      roleRows: [{ roles: { name: "Chapter Admin" } }],
    });
    const res = await handleSendReminder(makeReq({ send_to_all: true }), {
      env: makeEnv(),
      createClient: () => client,
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("Chapter Admin must belong to a chapter");
  });

  it("returns 500 when send_to_all query errors", async () => {
    const client = makeAdminClient({
      pendingErr: { message: "query failed" },
    });
    const res = await handleSendReminder(makeReq({ send_to_all: true, chapter_id: "ch-2" }), {
      env: makeEnv(),
      createClient: () => client,
    });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("query failed");
  });

  it("returns 200 with sent: 0 when no target members exist", async () => {
    const client = makeAdminClient({ pendingRows: null });
    const res1 = await handleSendReminder(makeReq({ send_to_all: true }), {
      env: makeEnv(),
      createClient: () => client,
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ success: true, sent: 0, failed: 0, errors: [], total_attempted: 0 });

    const res2 = await handleSendReminder(makeReq({}), {
      env: makeEnv(),
      createClient: () => client,
    });
    expect(res2.status).toBe(200);
    expect((await res2.json()).total_attempted).toBe(0);
  });

  it("processes send_to_all for Chapter Admin and handles all per-member branches", async () => {
    const client = makeAdminClient({
      callerMember: { id: "m-ca", chapter_id: "ch-1" },
      roleRows: [{ roles: { name: "Chapter Admin" } }],
      pendingRows: [
        { id: "m-missing" },
        { id: "m-onboarded" },
        { id: "m-other-ch" },
        { id: "m-no-auth" },
        { id: "m-auth-err" },
        { id: "m-confirmed" },
        { id: "m-invite-ok" },
        { id: "m-magic-ok" },
        { id: "m-login-fallback" },
        { id: "m-email-fail" },
        { id: "m-throw" },
      ],
      throwOnMemberId: "m-throw",
      membersById: {
        "m-missing": null,
        "m-onboarded": { id: "m-onboarded", user_id: "u-2", onboarding_completed: true, chapter_id: "ch-1" },
        "m-other-ch": { id: "m-other-ch", user_id: "u-3", onboarding_completed: false, chapter_id: "ch-99" },
        "m-no-auth": { id: "m-no-auth", user_id: "u-4", onboarding_completed: false, chapter_id: "ch-1" },
        "m-auth-err": { id: "m-auth-err", user_id: "u-4b", onboarding_completed: false, chapter_id: "ch-1" },
        "m-confirmed": {
          id: "m-confirmed",
          user_id: "u-5",
          first_name: "Dev",
          last_name: "Shah",
          onboarding_completed: false,
          chapter_id: "ch-1",
          chapters: { name: "Dallas" },
        },
        "m-invite-ok": {
          id: "m-invite-ok",
          user_id: "u-6",
          first_name: "Pending",
          onboarding_completed: false,
          chapter_id: "ch-1",
          chapters: null,
        },
        "m-magic-ok": {
          id: "m-magic-ok",
          user_id: "u-7",
          first_name: "Kiran",
          onboarding_completed: false,
          chapter_id: "ch-1",
        },
        "m-login-fallback": {
          id: "m-login-fallback",
          user_id: "u-8",
          first_name: "Neha",
          onboarding_completed: false,
          chapter_id: "ch-1",
        },
        "m-email-fail": {
          id: "m-email-fail",
          user_id: "u-9",
          first_name: "Raj",
          onboarding_completed: false,
          chapter_id: "ch-1",
        },
      },
      authUsersById: {
        "u-4": { user: null, error: null },
        "u-4b": { user: null, error: { message: "lookup failed" } },
        "u-5": { user: { email: "confirmed@x.com", email_confirmed_at: "2026-01-01" }, error: null },
        "u-6": { user: { email: "invite@x.com", user_metadata: { first_name: "MetaName" } }, error: null },
        "u-7": { user: { email: "magic@x.com" }, error: null },
        "u-8": { user: { email: "fallback@x.com" }, error: null },
        "u-9": { user: { email: "fail@x.com" }, error: null },
      },
      generateLinkImpl: async ({ type, email }) => {
        if (email === "invite@x.com" && type === "invite") {
          return { data: { properties: { action_link: "https://invite.link" } }, error: null };
        }
        if (email === "magic@x.com" && type === "magiclink") {
          return { data: { properties: { action_link: "https://magic.link" } }, error: null };
        }
        return { data: null, error: { message: `${type} failed` } };
      },
    });

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const parsed = JSON.parse(String(init.body));
      if (parsed.to === "fail@x.com") {
        return new Response("upstream error", { status: 502 });
      }
      if (parsed.to === "fallback@x.com") {
        return new Response("not-json", { status: 200 });
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    const res = await handleSendReminder(
      makeReq({ send_to_all: true }),
      {
        env: makeEnv(),
        createClient: () => client,
        fetch: fetchMock as unknown as typeof fetch,
      } as SendReminderDeps,
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.sent).toBe(4);
    expect(json.failed).toBe(7);
    expect(json.total_attempted).toBe(11);
    expect(json.errors.length).toBe(7);
  });

  it("supports selected member_ids mode", async () => {
    const client = makeAdminClient({
      membersById: {
        "m-sel": {
          id: "m-sel",
          user_id: "u-sel",
          first_name: "Asha",
          onboarding_completed: false,
          chapter_id: "ch-1",
          chapters: { name: "Houston" },
        },
      },
      authUsersById: {
        "u-sel": { user: { email: "asha@x.com", email_confirmed_at: "2026-01-01" }, error: null },
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res = await handleSendReminder(makeReq({ member_ids: ["m-sel"] }), {
      env: makeEnv(),
      createClient: () => client,
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).sent).toBe(1);
  });

  it("handles unhandled top-level exception with 500", async () => {
    const client = makeAdminClient({});
    const badReq = new Request("https://x", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt" },
      body: "{bad-json",
    });
    const res = await handleSendReminder(badReq, { env: makeEnv(), createClient: () => client });
    expect(res.status).toBe(500);
  });
});
