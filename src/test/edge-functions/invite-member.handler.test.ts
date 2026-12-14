import { describe, it, expect, vi } from "vitest";
import {
  handleInviteMember,
  type InviteMemberDeps,
} from "../../../supabase/functions/invite-member/handler.ts";

function makeReq(
  method = "POST",
  body?: unknown,
  headers: Record<string, string> = { Authorization: "Bearer jwt" },
) {
  return new Request("https://example.test/invite-member", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeDeps(overrides: {
  env?: Record<string, string | undefined>;
  getUser?: () => Promise<unknown>;
  listUsers?: () => Promise<unknown>;
  generateLink?: () => Promise<unknown>;
  from?: (table: string) => unknown;
  fetch?: typeof globalThis.fetch;
} = {}): InviteMemberDeps {
  const envMap: Record<string, string | undefined> = {
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-key",
    ...overrides.env,
  };

  let memberCalls = 0;
  const defaultFrom = (table: string) => {
    if (table === "members") {
      memberCalls++;
      if (memberCalls === 1) {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: "m-caller", first_name: "Admin", last_name: "One" },
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: "m-target", first_name: "", last_name: "", chapter_id: null },
            }),
          }),
        }),
        update: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }),
        insert: () => ({
          select: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-new" }, error: null }) }),
        }),
      };
    }
    if (table === "role_assignments") {
      return {
        select: () => ({
          eq: () => ({
            or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }),
          }),
        }),
      };
    }
    if (table === "chapters") {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { name: "Surat" } }) }),
        }),
      };
    }
    return {};
  };

  const client = {
    auth: {
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({ data: { user: { id: "u-caller" } }, error: null }),
      admin: {
        listUsers: overrides.listUsers ?? vi.fn().mockResolvedValue({ data: { users: [] }, error: null }),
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

describe("invite-member handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleInviteMember(makeReq("OPTIONS"), makeDeps());
    expect(res.status).toBe(200);
  });

  it("returns 401 when caller auth fails", async () => {
    const res = await handleInviteMember(
      makeReq("POST", { email: "a@b.com", first_name: "A" }, {}),
      makeDeps({
        env: { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined },
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: "bad" } }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 when caller has no member profile", async () => {
    const res = await handleInviteMember(
      makeReq("POST", { email: "a@b.com", first_name: "A" }),
      makeDeps({
        from: vi.fn().mockReturnValue({
          select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("returns 403 when caller lacks allowed role (and handles null roleRows / null role)", async () => {
    const res1 = await handleInviteMember(
      makeReq("POST", { email: "a@b.com", first_name: "A" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m1" } }) }) }) };
          }
          return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: null }] }) }) }) };
        }),
      }),
    );
    expect(res1.status).toBe(403);

    const res2 = await handleInviteMember(
      makeReq("POST", { email: "a@b.com", first_name: "A" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m1" } }) }) }) };
          }
          return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: null }) }) }) };
        }),
      }),
    );
    expect(res2.status).toBe(403);
  });

  it("returns 400 when email or first_name is missing", async () => {
    const res = await handleInviteMember(makeReq("POST", { email: "a@b.com", first_name: "  " }), makeDeps());
    expect(res.status).toBe(400);
  });

  it("returns 500 when listUsers fails", async () => {
    const res = await handleInviteMember(
      makeReq("POST", { email: "a@b.com", first_name: "Asha" }),
      makeDeps({ listUsers: vi.fn().mockResolvedValue({ data: null, error: { message: "list err" } }) }),
    );
    expect(res.status).toBe(500);
  });

  it("returns 409 when existing user is already fully onboarded", async () => {
    let calls = 0;
    const res = await handleInviteMember(
      makeReq("POST", { email: "done@example.com", first_name: "Asha" }),
      makeDeps({
        listUsers: vi.fn().mockResolvedValue({
          data: { users: [{ id: "u-done", email: "done@example.com" }] },
          error: null,
        }),
        from: vi.fn((table: string) => {
          if (table === "members") {
            calls++;
            if (calls === 1) {
              return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-c" } }) }) }) };
            }
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { id: "m-d", first_name: "Real", last_name: "Name", onboarding_completed: true },
                  }),
                }),
              }),
            };
          }
          return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }) }) }) };
        }),
      }),
    );
    expect(res.status).toBe(409);
  });

  it("existing non-onboarded user: returns 500 when magiclink generation fails (with and without error)", async () => {
    let calls = 0;
    const makeFrom = () => vi.fn((table: string) => {
      if (table === "members") {
        calls++;
        if (calls === 1) {
          return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-c" } }) }) }) };
        }
        return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }) };
      }
      return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }) }) }) };
    });

    const res1 = await handleInviteMember(
      makeReq("POST", { email: "ex@example.com", first_name: "Asha" }),
      makeDeps({
        listUsers: vi.fn().mockResolvedValue({ data: { users: [{ id: "u-ex", email: "ex@example.com" }] }, error: null }),
        from: makeFrom(),
        generateLink: vi.fn().mockResolvedValue({ data: null, error: { message: "ml err" } }),
      }),
    );
    expect(res1.status).toBe(500);

    calls = 0;
    const res2 = await handleInviteMember(
      makeReq("POST", { email: "ex@example.com", first_name: "Asha" }),
      makeDeps({
        listUsers: vi.fn().mockResolvedValue({ data: { users: [{ id: "u-ex", email: "ex@example.com" }] }, error: null }),
        from: makeFrom(),
        generateLink: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    );
    expect(res2.status).toBe(500);
  });

  it("existing non-onboarded user: succeeds via magiclink, inserts new member row, handles missing chapter", async () => {
    let calls = 0;
    const res = await handleInviteMember(
      makeReq("POST", { email: "ex@example.com", first_name: "Asha", chapter_id: "ch-1" }),
      makeDeps({
        listUsers: vi.fn().mockResolvedValue({ data: { users: [{ id: "u-ex", email: "ex@example.com" }] }, error: null }),
        from: vi.fn((table: string) => {
          if (table === "members") {
            calls++;
            if (calls === 1) {
              return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-c", first_name: null, last_name: null } }) }) }) };
            }
            return {
              select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
              insert: () => ({
                select: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-ins" }, error: null }) }),
              }),
            };
          }
          if (table === "chapters") {
            return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }) };
          }
          return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }) }) }) };
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, user_id: "u-ex", member_id: "m-ins" });
  });

  it("new user: returns 500 when invite generateLink fails (with and without error, and empty meta)", async () => {
    const res1 = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Pending" }),
      makeDeps({ generateLink: vi.fn().mockResolvedValue({ data: null, error: { message: "inv err" } }) }),
    );
    expect(res1.status).toBe(500);

    const res2 = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({ generateLink: vi.fn().mockResolvedValue({ data: null, error: null }) }),
    );
    expect(res2.status).toBe(500);

    const res3 = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({ generateLink: vi.fn().mockResolvedValue({ data: { properties: { action_link: "https://x" }, user: null }, error: null }) }),
    );
    expect(res3.status).toBe(500);

    const res4 = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({ generateLink: vi.fn().mockResolvedValue({ data: {}, error: null }) }),
    );
    expect(res4.status).toBe(500);
  });

  it("returns 500 when updating existing member row fails", async () => {
    let calls = 0;
    const res = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({
        from: vi.fn((table: string) => {
          if (table === "members") {
            calls++;
            if (calls === 1) {
              return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-c" } }) }) }) };
            }
            return {
              select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-t" } }) }) }),
              update: () => ({ eq: vi.fn().mockResolvedValue({ error: { message: "upd fail" } }) }),
            };
          }
          return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }) }) }) };
        }),
      }),
    );
    expect(res.status).toBe(500);
  });

  it("returns 500 when inserting new member row fails (with and without error)", async () => {
    const makeFrom = (insErr: unknown) => {
      let calls = 0;
      return vi.fn((table: string) => {
        if (table === "members") {
          calls++;
          if (calls === 1) {
            return { select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "m-c" } }) }) }) };
          }
          return {
            select: () => ({ eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null }) }) }),
            insert: () => ({
              select: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: null, error: insErr }) }),
            }),
          };
        }
        return { select: () => ({ eq: () => ({ or: vi.fn().mockResolvedValue({ data: [{ roles: { name: "Global Admin" } }] }) }) }) };
      });
    };

    const res1 = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({ from: makeFrom({ message: "ins fail" }) }),
    );
    expect(res1.status).toBe(500);

    const res2 = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({ from: makeFrom(null) }),
    );
    expect(res2.status).toBe(500);
  });

  it("returns 500 when send-email fails", async () => {
    const res = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha", last_name: "Shah", chapter_id: "ch-1" }),
      makeDeps({ fetch: vi.fn().mockResolvedValue(new Response("smtp err", { status: 502 })) }),
    );
    expect(res.status).toBe(500);
  });

  it("succeeds for new user with existing trigger-created member row", async () => {
    const res = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha", last_name: "Shah", chapter_id: "ch-1" }),
      makeDeps(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, user_id: "u-new", member_id: "m-target" });
  });

  it("returns 500 on unhandled exception", async () => {
    const res = await handleInviteMember(
      makeReq("POST", { email: "new@example.com", first_name: "Asha" }),
      makeDeps({ getUser: vi.fn().mockRejectedValue(new Error("fatal")) }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "fatal" });
  });
});
