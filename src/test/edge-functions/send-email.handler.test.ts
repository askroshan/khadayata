import { describe, it, expect, vi } from "vitest";
import { handleSendEmail, type SendEmailDeps } from "../../../supabase/functions/send-email/handler";

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    ACUMBAMAIL_AUTH_TOKEN: "acum-token",
    EMAILIT_API_KEY: "emailit-key",
    SUPABASE_SERVICE_ROLE_KEY: "srv-secret",
    SUPABASE_URL: "https://proj.supabase.co",
    ...overrides,
  };
  return (key: string) => base[key];
}

function makeReq(
  body: unknown,
  opts: { method?: string; headers?: Record<string, string> } = {},
) {
  return new Request("https://proj.supabase.co/functions/v1/send-email", {
    method: opts.method ?? "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer srv-secret",
      ...opts.headers,
    },
    body: opts.method === "OPTIONS" ? undefined : JSON.stringify(body),
  });
}

describe("send-email handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleSendEmail(
      new Request("https://x", { method: "OPTIONS" }),
      { env: makeEnv() },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns 500 when neither ACUMBAMAIL_AUTH_TOKEN nor EMAILIT_API_KEY is configured", async () => {
    const res = await handleSendEmail(
      makeReq({ template: "welcome", to: "a@b.com" }),
      {
        env: makeEnv({ ACUMBAMAIL_AUTH_TOKEN: undefined, EMAILIT_API_KEY: undefined }),
      },
    );
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toContain("Email not configured");
  });

  it("returns 401 when non-internal caller has no bearer token", async () => {
    const res = await handleSendEmail(
      new Request("https://x", { method: "POST", body: JSON.stringify({}) }),
      { env: makeEnv({ SUPABASE_SERVICE_ROLE_KEY: undefined, SUPABASE_URL: undefined }) },
    );
    expect(res.status).toBe(401);
  });

  it("returns 401 when non-internal caller JWT fails auth verification", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));
    const res = await handleSendEmail(
      makeReq({ template: "welcome", to: "a@b.com" }, { headers: { Authorization: "Bearer user-jwt" } }),
      { env: makeEnv(), fetch: fetchMock as unknown as typeof fetch },
    );
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://proj.supabase.co/auth/v1/user",
      expect.objectContaining({
        headers: { Authorization: "Bearer user-jwt", Apikey: "srv-secret" },
      }),
    );
  });

  it("returns 400 when to or template is missing", async () => {
    const res = await handleSendEmail(
      makeReq({ template: "welcome" }),
      { env: makeEnv() },
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("to and template are required");
  });

  it("blocks all recipients when DISABLE_OUTBOUND_EMAIL is enabled with no allowlist", async () => {
    for (const val of ["1", "true", "yes", "on"]) {
      const res = await handleSendEmail(
        makeReq({ template: "welcome", to: ["a@example.com", ""] }),
        { env: makeEnv({ DISABLE_OUTBOUND_EMAIL: val }) },
      );
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error).toContain("DISABLE_OUTBOUND_EMAIL");
      expect(json.blocked_count).toBe(2);
    }
  });

  it("enforces EMAIL_ALLOWLIST with @domain, exact email, and substring rules", async () => {
    const sendEmailMock = vi.fn().mockResolvedValue({
      ok: true,
      provider: "acumbamail",
      fallbackUsed: false,
      status: 200,
      result: { id: "1" },
    });

    // Allowed via @domain, exact email, and substring
    const okRes = await handleSendEmail(
      makeReq({
        template: "welcome",
        to: ["u@allowed.org", "exact@test.com", "cov-user@other.net"],
      }),
      {
        env: makeEnv({
          EMAIL_ALLOWLIST: "@allowed.org, exact@test.com, cov",
        }),
        sendTransactionalEmail: sendEmailMock,
      },
    );
    expect(okRes.status).toBe(200);

    // Blocked when not on allowlist (without DISABLE_OUTBOUND_EMAIL)
    const blockedRes = await handleSendEmail(
      makeReq({ template: "welcome", to: "stranger@nope.com" }),
      {
        env: makeEnv({ EMAIL_ALLOWLIST: "@allowed.org" }),
        sendTransactionalEmail: sendEmailMock,
      },
    );
    expect(blockedRes.status).toBe(403);
    const json = await blockedRes.json();
    expect(json.error).toBe("Recipient not on EMAIL_ALLOWLIST.");
  });

  it("rejects non-internal caller trying to fan out to multiple recipients", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "u1" }), { status: 200 }));
    const res = await handleSendEmail(
      makeReq(
        { template: "welcome", to: ["a@b.com", "c@d.com"] },
        { headers: { Authorization: "Bearer user-jwt" } },
      ),
      { env: makeEnv(), fetch: fetchMock as unknown as typeof fetch },
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("Only one recipient is allowed");
  });

  it("allows non-internal caller for 1 recipient and ignores override_subject/override_html", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "u1" }), { status: 200 }));
    const sendEmailMock = vi.fn().mockResolvedValue({
      ok: true,
      provider: "emailit",
      fallbackUsed: true,
      status: 200,
      rejectedRecipients: [{ email: "x@y.com", reason: "bad" }],
      result: { ok: true },
    });
    const buildHtmlMock = vi.fn().mockReturnValue({ subject: "Safe Subject", html: "<p>Safe</p>" });

    const res = await handleSendEmail(
      makeReq(
        {
          template: "welcome",
          to: "user@example.com",
          name: "Rohan",
          override_subject: "Hacked",
          override_html: "<script>bad</script>",
        },
        { headers: { Authorization: "Bearer user-jwt" } },
      ),
      {
        env: makeEnv({
          ACUMBAMAIL_AUTH_TOKEN: undefined,
          EMAILIT_API_KEY: "emailit-key",
          EMAIL_MIN_CONFIDENCE_SCORE: "not-a-number",
          EMAIL_VERIFICATION_MODE: "full",
          EMAIL_FROM: "custom@khadayataonline.com",
        }),
        fetch: fetchMock as unknown as typeof fetch,
        sendTransactionalEmail: sendEmailMock,
        buildEmailHtml: buildHtmlMock,
      } as SendEmailDeps,
    );

    expect(res.status).toBe(200);
    expect(buildHtmlMock).toHaveBeenCalledWith("welcome", { name: "Rohan" });
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        fromEmail: "custom@khadayataonline.com",
        subject: "Safe Subject",
        html: "<p>Safe</p>",
      }),
      expect.objectContaining({
        minConfidenceScore: 80,
        verificationMode: "full",
      }),
    );
  });

  it("allows internal caller to override subject and html and handles delivery failure", async () => {
    const sendEmailMock = vi.fn().mockResolvedValue({
      ok: false,
      provider: "acumbamail",
      fallbackUsed: false,
      status: 502,
      details: "upstream down",
      rejectedRecipients: [],
    });

    const res = await handleSendEmail(
      makeReq({
        template: "welcome",
        to: "a@b.com",
        vars: { name: "Existing" },
        name: "Ignored",
        override_subject: "Custom Subject",
        override_html: "<p>Custom</p>",
      }),
      {
        env: makeEnv({ EMAIL_MIN_CONFIDENCE_SCORE: "90" }),
        sendTransactionalEmail: sendEmailMock,
      },
    );

    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error).toBe("Email delivery failed");
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "Custom Subject",
        html: "<p>Custom</p>",
      }),
      expect.objectContaining({
        minConfidenceScore: 90,
        verificationMode: "fast",
      }),
    );
  });

  it("returns delivery.error when provided on failure", async () => {
    const sendEmailMock = vi.fn().mockResolvedValue({
      ok: false,
      provider: "emailit",
      fallbackUsed: true,
      status: 422,
      error: "Rejected by provider",
    });

    const res = await handleSendEmail(
      makeReq({ template: "welcome", to: "a@b.com" }),
      { env: makeEnv(), sendTransactionalEmail: sendEmailMock },
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toBe("Rejected by provider");
  });

  it("catches unexpected exceptions and returns 500", async () => {
    const badReq = new Request("https://x", {
      method: "POST",
      headers: { Authorization: "Bearer srv-secret" },
      body: "{invalid-json",
    });
    const res = await handleSendEmail(badReq, { env: makeEnv() });
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBeTruthy();
  });
});
