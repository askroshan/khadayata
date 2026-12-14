import { describe, it, expect, vi } from "vitest";
import { handleWeeklyDigest } from "../../../supabase/functions/weekly-digest/handler";

function makeEnv() {
  const map: Record<string, string> = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "svc-secret-key",
  };
  return (key: string) => map[key];
}

function makeSupabase(opts: {
  user?: { id: string } | null;
  userErr?: Error | null;
  isAdmin?: boolean;
  news?: Array<{ id: string; title: string; summary: string | null; article_type: string }> | null;
  events?: Array<{ id: string; title: string; event_date: string; venue: string | null }> | null;
  campaigns?: Array<{ id: string; title: string; goal_amount: number; currency: string }> | null;
  subscribers?: Array<{ id: string; first_name: string | null; last_name: string | null; user_id: string }> | null;
  authEmails?: Record<string, string | null>;
} = {}) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: opts.user === undefined ? { id: "admin-1" } : opts.user },
        error: opts.userErr ?? null,
      }),
      admin: {
        getUserById: vi.fn().mockImplementation(async (uid: string) => {
          const email = opts.authEmails?.[uid];
          return { data: email ? { user: { email } } : { user: null } };
        }),
      },
    },
    rpc: vi.fn().mockResolvedValue({
      data: opts.isAdmin === undefined ? true : opts.isAdmin,
    }),
    from: vi.fn((table: string) => {
      if (table === "content_news") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              gte: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({
                    data: opts.news === undefined ? [] : opts.news,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "events") {
        return {
          select: vi.fn().mockReturnValue({
            gte: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: opts.events === undefined ? [] : opts.events,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "fundraising_campaigns") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: opts.campaigns === undefined ? [] : opts.campaigns,
              }),
            }),
          }),
        };
      }
      if (table === "members") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              not: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: opts.subscribers === undefined ? [] : opts.subscribers,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  };
}

describe("weekly-digest handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "OPTIONS",
      }),
      { env: makeEnv(), createClient: vi.fn(), fetch: vi.fn() },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns 401 when missing/invalid bearer token", async () => {
    const sb = makeSupabase({ user: null, userErr: new Error("bad token") });
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
      }),
      { env: makeEnv(), createClient: () => sb, fetch: vi.fn() },
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns 403 when authenticated user is not Global Admin", async () => {
    const sb = makeSupabase({ isAdmin: false });
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
        headers: { Authorization: "Bearer member-jwt" },
      }),
      { env: makeEnv(), createClient: () => sb, fetch: vi.fn() },
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
  });

  it("returns early when there is no content to digest", async () => {
    const sb = makeSupabase({ news: null, events: null, campaigns: null });
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
        headers: { Authorization: "Bearer svc-secret-key" },
      }),
      { env: makeEnv(), createClient: () => sb, fetch: vi.fn() },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: "No content to digest this week",
      sent: 0,
    });
  });

  it("returns early when there are no subscribers", async () => {
    const sb = makeSupabase({
      news: [{ id: "1", title: "News 1", summary: null, article_type: "news" }],
      subscribers: [],
    });
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
        headers: { Authorization: "Bearer admin-jwt" },
      }),
      { env: makeEnv(), createClient: () => sb, fetch: vi.fn() },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: "No subscribers found",
      sent: 0,
    });
  });

  it("builds full digest HTML and sends emails in batches, counting only ok responses", async () => {
    const sb = makeSupabase({
      news: [
        { id: "n1", title: "Annual Meet", summary: "Big turnout", article_type: "news" },
        { id: "n2", title: "Quick Update", summary: null, article_type: "news" },
      ],
      events: [
        { id: "e1", title: "Garba Night", event_date: "2026-10-15T18:00:00Z", venue: "Community Hall" },
        { id: "e2", title: "Online Townhall", event_date: "2026-10-20T18:00:00Z", venue: null },
      ],
      campaigns: [
        { id: "c1", title: "Scholarship Fund", goal_amount: 50000, currency: "USD" },
      ],
      subscribers: [
        { id: "m1", first_name: "Rohan", last_name: "Shah", user_id: "u1" },
        { id: "m2", first_name: null, last_name: null, user_id: "u2" },
        { id: "m3", first_name: "No", last_name: "Email", user_id: "u3" },
      ],
      authEmails: {
        u1: "rohan@example.com",
        u2: "member2@example.com",
        u3: null,
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("ok", { status: 200 }))
      .mockResolvedValueOnce(new Response("fail", { status: 500 }));

    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
        headers: { Authorization: "Bearer svc-secret-key" },
      }),
      {
        env: makeEnv(),
        createClient: () => sb,
        fetch: fetchMock as unknown as typeof globalThis.fetch,
        now: () => Date.parse("2026-10-01T00:00:00Z"),
      },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: "Weekly digest sent",
      sent: 1,
      content: { news_count: 2, events_count: 2, campaigns_count: 1 },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(firstPayload.to).toBe("rohan@example.com");
    expect(firstPayload.vars.name).toBe("Rohan Shah");
    expect(firstPayload.vars.announcement_body).toContain("This Week's News");
    expect(firstPayload.vars.announcement_body).toContain("Upcoming Events");
    expect(firstPayload.vars.announcement_body).toContain("Active Campaigns");

    const secondPayload = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(secondPayload.vars.name).toBe("Member");
  });

  it("handles digest with only one section populated (omits empty sections)", async () => {
    const sb = makeSupabase({
      news: [],
      events: [],
      campaigns: [{ id: "c1", title: "Temple", goal_amount: 1000, currency: "INR" }],
      subscribers: [{ id: "m1", first_name: "Priya", last_name: "", user_id: "u1" }],
      authEmails: { u1: "priya@example.com" },
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response("ok", { status: 200 }));
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
        headers: { Authorization: "Bearer svc-secret-key" },
      }),
      {
        env: makeEnv(),
        createClient: () => sb,
        fetch: fetchMock as unknown as typeof globalThis.fetch,
      },
    );

    expect(res.status).toBe(200);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body).vars.announcement_body;
    expect(body).not.toContain("This Week's News");
    expect(body).not.toContain("Upcoming Events");
    expect(body).toContain("Active Campaigns");
  });

  it("returns 500 on unexpected error", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleWeeklyDigest(
      new Request("https://example.supabase.co/functions/v1/weekly-digest", {
        method: "POST",
        headers: { Authorization: "Bearer svc-secret-key" },
      }),
      {
        env: makeEnv(),
        createClient: () => {
          throw new Error("boom");
        },
        fetch: vi.fn(),
      },
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "boom" });
    errSpy.mockRestore();
  });
});
