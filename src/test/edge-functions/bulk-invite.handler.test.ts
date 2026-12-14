import { describe, it, expect, vi } from "vitest";
import {
  handleBulkInvite,
  MAX_BATCH,
  type BulkInviteDeps,
} from "../../../supabase/functions/bulk-invite/handler.ts";

function makeReq(
  method = "POST",
  body?: unknown,
  headers: Record<string, string> = { Authorization: "Bearer jwt-token" },
) {
  return new Request("https://example.test/bulk-invite", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeDeps(overrides: {
  env?: Record<string, string | undefined>;
  getUser?: () => Promise<unknown>;
  listUsers?: () => Promise<unknown>;
  generateLink?: (args: { type: string; email: string }) => Promise<unknown>;
  from?: (table: string) => unknown;
  fetch?: typeof globalThis.fetch;
} = {}): BulkInviteDeps {
  const envMap: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    ...overrides.env,
  };

  const defaultFrom = (table: string) => {
    if (table === "members") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: "m-caller", first_name: "Admin", last_name: "User", chapter_id: "ch-1" },
            }),
          }),
        }),
        update: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
    }
    if (table === "role_assignments") {
      return {
        select: () => ({
          eq: () => ({
            or: vi.fn().mockResolvedValue({
              data: [{ roles: { name: "Global Admin" } }],
            }),
          }),
        }),
      };
    }
    if (table === "chapters") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: { name: "Ahmedabad" } }),
          }),
        }),
      };
    }
    return {};
  };

  const client = {
    auth: {
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({
        data: { user: { id: "u-caller" } },
        error: null,
      }),
      admin: {
        listUsers: overrides.listUsers ?? vi.fn().mockResolvedValue({ data: { users: [] } }),
        generateLink: overrides.generateLink ?? vi.fn().mockResolvedValue({
          data: { properties: { action_link: "https://invite.link" }, user: { id: "u-new" } },
          error: null,
        }),
      },
    },
    from: overrides.from ?? vi.fn(defaultFrom),
  };

  return {
    env: (k) => envMap[k],
    createClient: vi.fn(() => client),
    fetch: overrides.fetch ?? vi.fn().mockResolvedValue(new Response("ok", { status: 200 })),
  };
}

describe("bulk-invite handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleBulkInvite(makeReq("OPTIONS"), makeDeps());
    expect(res.status).toBe(200);
  });

  it("returns 401 when caller auth fails", async () => {
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["a@b.com"] }, {}),
      makeDeps({
        env: { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined },
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "bad" } }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 when caller has no member profile", async () => {
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["a@b.com"] }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("returns 403 when caller lacks allowed role", async () => {
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["a@b.com"] }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return {
              select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m1" } }) }) }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                or: vi.fn().mockResolvedValue({ data: [{ roles: null }] }),
              }),
            }),
          };
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("returns 403 when roleRows is null", async () => {
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["a@b.com"] }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return {
              select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m1" } }) }) }),
            };
          }
          return {
            select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: null }) }) }),
          };
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("returns 400 when emails is empty or missing", async () => {
    const res = await handleBulkInvite(makeReq("POST", { emails: [] }), makeDeps());
    expect(res.status).toBe(400);
  });

  it("returns 400 when emails exceeds MAX_BATCH", async () => {
    const emails = Array.from({ length: MAX_BATCH + 1 }, (_, i) => `u${i}@example.com`);
    const res = await handleBulkInvite(makeReq("POST", { emails }), makeDeps());
    expect(res.status).toBe(400);
  });

  it("invites new user, skips blank email, inserts member row, and sends email", async () => {
    let memberCalls = 0;
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["  ", "new@example.com"], chapter_id: "ch-2", first_name: "Asha" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            memberCalls++;
            if (memberCalls === 1) {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { id: "m-caller", first_name: null, last_name: null, chapter_id: "ch-1" },
                    }),
                  }),
                }),
              };
            }
            return {
              select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
              insert: vi.fn().mockResolvedValue({ error: null }),
            };
          }
          if (table === "role_assignments") {
            return {
              select: () => ({
                eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Chapter Admin" } }] }) }),
              }),
            };
          }
          return {
            select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
          };
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, sent: 1, failed: 0, skipped: 0 });
  });

  it("skips fully onboarded existing user and handles null existingUsers", async () => {
    let memberCalls = 0;
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["done@example.com"] }),
      makeDeps({
        listUsers: vi.fn().mockResolvedValue({
          data: { users: [{ id: "u-no-email" }, { id: "u-done", email: "done@example.com" }] },
        }),
        from: vi.fn((table: string) => {
          if (table === "members") {
            memberCalls++;
            if (memberCalls === 1) {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { id: "m-caller", first_name: "A", last_name: "B", chapter_id: null },
                    }),
                  }),
                }),
              };
            }
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { onboarding_completed: true, first_name: "Real", last_name: "Name" },
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }) }),
            }),
          };
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, skipped: 1, failed: 0 });
  });

  it("falls back to magiclink when invite link fails, handles magiclink success, email failure, and both failing", async () => {
    const generateLink = vi.fn(async ({ type, email }: { type: string; email: string }) => {
      if (email === "ml-ok@example.com") {
        if (type === "invite") return { data: { user: { id: "u-from-link" }, properties: {} }, error: null };
        return { data: { properties: { action_link: "https://ml.link" }, user: { id: "u-ml" } }, error: null };
      }
      if (email === "ml-from-mluser@example.com") {
        if (type === "invite") return { data: null, error: { message: "exists" } };
        return { data: { properties: { action_link: "https://ml.link" }, user: { id: "u-ml2" } }, error: null };
      }
      if (email === "inv-empty-uid@example.com") {
        return { data: { properties: { action_link: "https://inv.link" }, user: { id: "" } }, error: null };
      }
      if (email === "ml-nouser-emailfail@example.com") {
        if (type === "invite") return { data: null, error: null };
        return { data: { properties: { action_link: "https://ml.link" }, user: null }, error: null };
      }
      if (email === "both-fail-1@example.com") {
        if (type === "invite") return { data: null, error: { message: "inv err" } };
        return { data: null, error: { message: "ml err" } };
      }
      if (email === "both-fail-2@example.com") {
        if (type === "invite") return { data: null, error: null };
        return { data: null, error: { message: "ml err 2" } };
      }
      if (email === "both-fail-3@example.com") {
        return { data: null, error: null };
      }
      if (email === "inv-email-fail@example.com") {
        return { data: { properties: { action_link: "https://inv.link" }, user: { id: "u-inv" } }, error: null };
      }
      throw new Error("boom-per-email");
    });

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.to === "ml-nouser-emailfail@example.com" || body.to === "inv-email-fail@example.com") {
        return new Response("err", { status: 500 });
      }
      return new Response("ok", { status: 200 });
    });

    const res = await handleBulkInvite(
      makeReq("POST", {
        emails: [
          "ml-ok@example.com",
          "ml-from-mluser@example.com",
          "inv-empty-uid@example.com",
          "ml-nouser-emailfail@example.com",
          "both-fail-1@example.com",
          "both-fail-2@example.com",
          "both-fail-3@example.com",
          "inv-email-fail@example.com",
          "throws@example.com",
        ],
        chapter_id: "ch-1",
      }),
      makeDeps({
        listUsers: vi.fn().mockResolvedValue({ data: null }),
        generateLink,
        fetch: fetchMock as unknown as typeof globalThis.fetch,
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.sent).toBe(3);
    expect(json.failed).toBe(6);
  });

  it("returns 500 on unhandled top-level exception", async () => {
    const res = await handleBulkInvite(
      makeReq("POST", { emails: ["a@b.com"] }),
      makeDeps({ getUser: vi.fn().mockRejectedValue(new Error("fatal")) }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "fatal" });
  });
});
