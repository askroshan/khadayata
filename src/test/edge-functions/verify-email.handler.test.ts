import { describe, it, expect, vi } from "vitest";
import { handleVerifyEmail } from "../../../supabase/functions/verify-email/handler";

describe("verify-email handler", () => {
  it("handles OPTIONS preflight", async () => {
    const res = await handleVerifyEmail(
      new Request("https://example.supabase.co/functions/v1/verify-email", {
        method: "OPTIONS",
      }),
      { env: () => undefined, verifyEmailDeliverability: vi.fn() },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns 400 when body is invalid JSON or email is missing/blank", async () => {
    const invalidJsonRes = await handleVerifyEmail(
      new Request("https://example.supabase.co/functions/v1/verify-email", {
        method: "POST",
        body: "not-json",
      }),
      { env: () => undefined, verifyEmailDeliverability: vi.fn() },
    );
    expect(invalidJsonRes.status).toBe(400);
    expect(await invalidJsonRes.json()).toEqual({
      allowed: false,
      error: "email is required",
    });

    const blankEmailRes = await handleVerifyEmail(
      new Request("https://example.supabase.co/functions/v1/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "   " }),
      }),
      { env: () => undefined, verifyEmailDeliverability: vi.fn() },
    );
    expect(blankEmailRes.status).toBe(400);
  });

  it("returns 200 when email is allowed and uses default env config", async () => {
    const verifyMock = vi.fn().mockResolvedValue({
      allowed: true,
      score: 95,
      risk: "low",
      result: "deliverable",
      reason: "ok",
    });

    const res = await handleVerifyEmail(
      new Request("https://example.supabase.co/functions/v1/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "  user@example.com  " }),
      }),
      { env: () => undefined, verifyEmailDeliverability: verifyMock },
    );

    expect(res.status).toBe(200);
    expect(verifyMock).toHaveBeenCalledWith("user@example.com", {
      acumbamailAuthToken: "",
      emailitApiKey: "",
      minConfidenceScore: 80,
      verificationMode: "fast",
      timeoutMs: 15000,
    });
    expect(await res.json()).toEqual({
      allowed: true,
      score: 95,
      risk: "low",
      result: "deliverable",
      is_disposable: false,
      reason: "ok",
    });
  });

  it("returns 422 when email is rejected and respects full mode + NaN score fallback", async () => {
    const verifyMock = vi.fn().mockResolvedValue({
      allowed: false,
      score: 10,
      risk: "high",
      result: "undeliverable",
      isDisposable: true,
      reason: "disposable domain",
    });

    const envMap: Record<string, string> = {
      EMAIL_MIN_CONFIDENCE_SCORE: "not-a-number",
      EMAIL_VERIFICATION_MODE: "full",
      ACUMBAMAIL_AUTH_TOKEN: "ac-tok",
      EMAILIT_API_KEY: "em-key",
    };

    const res = await handleVerifyEmail(
      new Request("https://example.supabase.co/functions/v1/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "temp@mailinator.com" }),
      }),
      { env: (k) => envMap[k], verifyEmailDeliverability: verifyMock },
    );

    expect(res.status).toBe(422);
    expect(verifyMock).toHaveBeenCalledWith("temp@mailinator.com", {
      acumbamailAuthToken: "ac-tok",
      emailitApiKey: "em-key",
      minConfidenceScore: 80,
      verificationMode: "full",
      timeoutMs: 15000,
    });
    expect(await res.json()).toEqual({
      allowed: false,
      score: 10,
      risk: "high",
      result: "undeliverable",
      is_disposable: true,
      reason: "disposable domain",
    });
  });

  it("returns 500 when verifyEmailDeliverability throws", async () => {
    const res = await handleVerifyEmail(
      new Request("https://example.supabase.co/functions/v1/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "user@example.com" }),
      }),
      {
        env: () => undefined,
        verifyEmailDeliverability: vi.fn().mockRejectedValue(new Error("timeout")),
      },
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ allowed: false, error: "timeout" });
  });
});
