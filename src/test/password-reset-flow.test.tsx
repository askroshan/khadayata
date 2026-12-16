import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderApp } from "./helpers/render-app";
import { Toaster } from "@/components/ui/toaster";
import { supabase } from "@/integrations/supabase/client";
import ResetPassword from "@/pages/ResetPassword";
import Auth from "@/pages/Auth";
import AuthVerifyRedirect from "@/pages/AuthVerifyRedirect";
import { Routes, Route, useLocation } from "react-router-dom";

function withToaster(ui: React.ReactElement) {
  return (
    <>
      <Toaster />
      {ui}
    </>
  );
}
import {
  resolveSafeSiteOrigin,
  buildResetActionUrl,
  classifyGenerateLinkError,
} from "../../supabase/functions/send-reset-email/link-utils";
import { buildSupabaseVerifyRedirectUrl } from "@/lib/auth-verify-redirect";

describe("Password reset link generation (send-reset-email/link-utils)", () => {
  it("allows production and local origins and rejects untrusted origins", () => {
    expect(resolveSafeSiteOrigin("https://khadayataonline.com")).toBe("https://khadayataonline.com");
    expect(resolveSafeSiteOrigin("https://www.khadayataonline.com/")).toBe("https://www.khadayataonline.com");
    expect(resolveSafeSiteOrigin("http://localhost:8080")).toBe("http://localhost:8080");
    expect(resolveSafeSiteOrigin("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173");
    expect(resolveSafeSiteOrigin("https://evil.example.com")).toBe("https://khadayataonline.com");
    expect(resolveSafeSiteOrigin("javascript:alert(1)")).toBe("https://khadayataonline.com");
    expect(resolveSafeSiteOrigin("not a valid url")).toBe("https://khadayataonline.com");
    expect(resolveSafeSiteOrigin(undefined)).toBe("https://khadayataonline.com");
  });

  it("builds direct /reset-password?token_hash=...&type=recovery URL for recovery links", () => {
    const url = buildResetActionUrl(
      {
        action_link: "https://khadayataonline.com/auth/v1/verify?token=abc&type=recovery&redirect_to=https://khadayataonline.com",
        hashed_token: "hashed-tok-123+/",
      },
      "recovery",
      "https://khadayataonline.com",
    );

    expect(url).toBe(
      "https://khadayataonline.com/reset-password?token_hash=hashed-tok-123%2B%2F&type=recovery",
    );
    expect(url).not.toContain("/auth/v1/verify");
  });

  it("falls back to action_link when hashed_token is absent", () => {
    const fallback = "https://khadayataonline.com/supabase/auth/v1/verify?token=abc&type=recovery";
    const url = buildResetActionUrl(
      { action_link: fallback },
      "recovery",
      "https://khadayataonline.com",
    );
    expect(url).toBe(fallback);
  });

  it("send-reset-email passes redirectTo to generateLink and uses buildResetActionUrl", () => {
    const src =
      readFileSync(
        resolve(__dirname, "../../supabase/functions/send-reset-email/index.ts"),
        "utf-8",
      ) +
      "\n" +
      readFileSync(
        resolve(__dirname, "../../supabase/functions/send-reset-email/handler.ts"),
        "utf-8",
      );
    expect(src).toMatch(/redirectTo/);
    expect(src).toMatch(/buildResetActionUrl/);
  });
});

describe("/auth/v1/verify legacy link forwarder (buildSupabaseVerifyRedirectUrl)", () => {
  it("forwards /auth/v1/verify recovery links to /supabase/auth/v1/verify with /reset-password redirect_to", () => {
    const target = buildSupabaseVerifyRedirectUrl(
      "https://khadayataonline.com/auth/v1/verify?token=abc123&type=recovery&redirect_to=https%3A%2F%2Fkhadayataonline.com",
      "https://khadayataonline.com/supabase",
    );
    expect(target).not.toBeNull();
    const parsed = new URL(target!);
    expect(parsed.origin).toBe("https://khadayataonline.com");
    expect(parsed.pathname).toBe("/supabase/auth/v1/verify");
    expect(parsed.searchParams.get("token")).toBe("abc123");
    expect(parsed.searchParams.get("type")).toBe("recovery");
    expect(parsed.searchParams.get("redirect_to")).toBe("https://khadayataonline.com/reset-password");
  });

  it("preserves query params for non-recovery types (invite/magiclink)", () => {
    const target = buildSupabaseVerifyRedirectUrl(
      "https://khadayataonline.com/auth/v1/verify?token=inv123&type=invite&redirect_to=https%3A%2F%2Fkhadayataonline.com%2Fonboarding",
      "https://khadayataonline.com/supabase",
    );
    const parsed = new URL(target!);
    expect(parsed.pathname).toBe("/supabase/auth/v1/verify");
    expect(parsed.searchParams.get("type")).toBe("invite");
    expect(parsed.searchParams.get("redirect_to")).toBe("https://khadayataonline.com/onboarding");
  });

  it("returns null to avoid redirect loops when VITE_SUPABASE_URL matches current origin without prefix", () => {
    const target = buildSupabaseVerifyRedirectUrl(
      "https://khadayataonline.com/auth/v1/verify?token=abc123&type=recovery",
      "https://khadayataonline.com",
    );
    expect(target).toBeNull();
  });
});

describe("ResetPassword page recovery flows", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState({}, "", "/");
  });

  it("accepts ?token_hash=...&type=recovery, verifies OTP on submit, and updates password", async () => {
    const verifySpy = vi.spyOn(supabase.auth, "verifyOtp").mockResolvedValueOnce({
      data: { user: null, session: null },
      error: null,
    });
    const updateSpy = vi.spyOn(supabase.auth, "updateUser").mockResolvedValueOnce({
      data: { user: null as never },
      error: null,
    });

    renderApp(withToaster(<ResetPassword />), {
      route: "/reset-password?token_hash=tok-hash-xyz&type=recovery",
    });

    expect(screen.getByText(/Set New Password/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/^New Password$/i), {
      target: { value: "StrongPass1!" },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm Password$/i), {
      target: { value: "StrongPass1!" },
    });

    const submitBtn = screen.getByRole("button", { name: /Update Password/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith({
        token_hash: "tok-hash-xyz",
        type: "recovery",
      });
      expect(updateSpy).toHaveBeenCalledWith({ password: "StrongPass1!" });
    });
  });

  it("shows error and skips updateUser when verifyOtp fails for expired token_hash", async () => {
    vi.spyOn(supabase.auth, "verifyOtp").mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: "Token has expired or is invalid" } as never,
    });
    const updateSpy = vi.spyOn(supabase.auth, "updateUser");

    renderApp(withToaster(<ResetPassword />), {
      route: "/reset-password?token_hash=expired-tok&type=recovery",
    });

    fireEvent.change(screen.getByLabelText(/^New Password$/i), {
      target: { value: "StrongPass1!" },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm Password$/i), {
      target: { value: "StrongPass1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Update Password/i }));

    await waitFor(() => {
      expect(document.body.textContent).toMatch(/expired|invalid/i);
    });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("unlocks reset form when onAuthStateChange emits PASSWORD_RECOVERY without hash", async () => {
    const callbacks: Array<(event: string, session: unknown) => void> = [];
    vi.spyOn(supabase.auth, "onAuthStateChange").mockImplementation((cb) => {
      callbacks.push(cb as (event: string, session: unknown) => void);
      return {
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never;
    });

    renderApp(withToaster(<ResetPassword />), { route: "/reset-password" });

    expect(screen.getByText(/Invalid Reset Link/i)).toBeTruthy();

    await act(async () => {
      for (const cb of callbacks) {
        cb("PASSWORD_RECOVERY", {});
      }
    });

    await waitFor(() => {
      expect(screen.getByText(/Set New Password/i)).toBeTruthy();
    });
  });
});

describe("Auth page forgot-password direct mode", () => {
  it("opens directly in forgot-password mode when ?mode=forgot is set", async () => {
    renderApp(withToaster(<Auth />), { route: "/auth?mode=forgot" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Send Reset Link/i })).toBeTruthy();
    });
  });

  it("opens directly in forgot-password mode on /forgot-password", async () => {
    renderApp(withToaster(<Auth />), { route: "/forgot-password" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Send Reset Link/i })).toBeTruthy();
    });
  });

  it("sends redirect_origin with the recovery request", async () => {
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/functions/v1/send-reset-email")) {
        return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }));
      }
      return realFetch(input, init);
    });
    renderApp(withToaster(<Auth />), { route: "/auth?mode=forgot" });
    const email = await screen.findByLabelText(/^Email$/i);
    fireEvent.change(email, { target: { value: "someone@example.com" } });
    fireEvent.submit(email.closest("form")!);
    const resetCall = () =>
      fetchSpy.mock.calls.find(([input]) => String(typeof input === "string" ? input : (input as Request).url ?? input).includes("send-reset-email"));
    await waitFor(() => expect(resetCall()).toBeTruthy());
    const [, init] = resetCall() as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ email: "someone@example.com", type: "recovery", redirect_origin: window.location.origin });
    fetchSpy.mockRestore();
  });
});

describe("send-reset-email generateLink error classification", () => {
  it("treats unknown users as user_not_found (no enumeration)", () => {
    expect(classifyGenerateLinkError("User not found", "recovery")).toBe("user_not_found");
    expect(classifyGenerateLinkError("No user with that email", "signup")).toBe("user_not_found");
  });

  it("treats an already-confirmed signup as already_confirmed, but only for signup", () => {
    const msg = "A user with this email address has already been registered";
    expect(classifyGenerateLinkError(msg, "signup")).toBe("already_confirmed");
    expect(classifyGenerateLinkError(msg, "recovery")).toBe("error");
  });

  it("reports anything else as error", () => {
    expect(classifyGenerateLinkError("database unavailable", "recovery")).toBe("error");
    expect(classifyGenerateLinkError(undefined, "recovery")).toBe("error");
  });
});

describe("AuthVerifyRedirect page (/auth/v1/verify)", () => {
  const originalLocation = window.location;

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(window, "location", { value: originalLocation, writable: true, configurable: true });
  });

  it("forwards to the configured Supabase verify endpoint", async () => {
    const replace = vi.fn();
    Object.defineProperty(window, "location", {
      value: {
        ...originalLocation,
        href: "https://khadayataonline.com/auth/v1/verify?token=abc&type=recovery",
        origin: "https://khadayataonline.com",
        search: "?token=abc&type=recovery",
        replace,
      },
      writable: true,
      configurable: true,
    });
    vi.stubEnv("VITE_SUPABASE_URL", "https://khadayataonline.com/supabase");

    renderApp(<AuthVerifyRedirect />, { route: "/auth/v1/verify?token=abc&type=recovery" });

    await waitFor(() => expect(replace).toHaveBeenCalled());
    const target = new URL(replace.mock.calls[0][0]);
    expect(target.pathname).toBe("/supabase/auth/v1/verify");
    expect(target.searchParams.get("redirect_to")).toBe("https://khadayataonline.com/reset-password");
  });

  it("falls back to /reset-password?token_hash when forwarding is impossible", async () => {
    Object.defineProperty(window, "location", {
      value: {
        ...originalLocation,
        href: "http://localhost:3000/auth/v1/verify?token=hash123&type=recovery",
        origin: "http://localhost:3000",
        search: "?token=hash123&type=recovery",
        replace: vi.fn(),
      },
      writable: true,
      configurable: true,
    });
    vi.stubEnv("VITE_SUPABASE_URL", "");

    function ResetProbe() {
      const loc = useLocation();
      return <p>reset-probe {loc.search}</p>;
    }

    renderApp(
      <Routes>
        <Route path="/auth/v1/verify" element={<AuthVerifyRedirect />} />
        <Route path="/reset-password" element={<ResetProbe />} />
      </Routes>,
      { route: "/auth/v1/verify?token=hash123&type=recovery" },
    );

    await waitFor(() => {
      expect(screen.getByText(/reset-probe \?token_hash=hash123&type=recovery/)).toBeTruthy();
    });
  });

  it("verifies ?token_hash=...&type=signup directly via verifyOtp and navigates to /dashboard", async () => {
    const verifySpy = vi.spyOn(supabase.auth, "verifyOtp").mockResolvedValueOnce({
      data: { user: null, session: null },
      error: null,
    });

    function DashboardProbe() {
      return <p>dashboard-probe</p>;
    }

    renderApp(
      <Routes>
        <Route path="/auth/v1/verify" element={<AuthVerifyRedirect />} />
        <Route path="/dashboard" element={<DashboardProbe />} />
      </Routes>,
      { route: "/auth/v1/verify?token_hash=signup-tok-1&type=signup" },
    );

    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith({
        token_hash: "signup-tok-1",
        type: "signup",
      });
      expect(screen.getByText("dashboard-probe")).toBeTruthy();
    });
    verifySpy.mockRestore();
  });

  it("shows error state and Go to Sign In when signup verifyOtp fails", async () => {
    const verifySpy = vi.spyOn(supabase.auth, "verifyOtp").mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: "Email link is invalid or has expired" } as never,
    });

    function AuthProbe() {
      return <p>auth-signin-probe</p>;
    }

    renderApp(
      <Routes>
        <Route path="/auth/v1/verify" element={<AuthVerifyRedirect />} />
        <Route path="/auth" element={<AuthProbe />} />
      </Routes>,
      { route: "/auth/v1/verify?token_hash=bad-signup&type=signup" },
    );

    await waitFor(() => {
      expect(screen.getByText(/Verification Link Issue/i)).toBeTruthy();
      expect(screen.getByText(/Email link is invalid or has expired/i)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Go to Sign In/i }));
    await waitFor(() => expect(screen.getByText("auth-signin-probe")).toBeTruthy());
    verifySpy.mockRestore();
  });

  it("redirects ?token_hash=...&type=recovery straight to /reset-password", async () => {
    function ResetProbe() {
      const loc = useLocation();
      return <p>reset-probe {loc.search}</p>;
    }

    renderApp(
      <Routes>
        <Route path="/auth/v1/verify" element={<AuthVerifyRedirect />} />
        <Route path="/reset-password" element={<ResetProbe />} />
      </Routes>,
      { route: "/auth/v1/verify?token_hash=rec-tok-9&type=recovery" },
    );

    await waitFor(() => {
      expect(screen.getByText(/reset-probe \?token_hash=rec-tok-9&type=recovery/)).toBeTruthy();
    });
  });

  it("offers a link to request a new reset email", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    function AuthProbe() {
      const loc = useLocation();
      return <p>auth-probe {loc.search}</p>;
    }
    renderApp(
      <Routes>
        <Route path="/auth/v1/verify" element={<AuthVerifyRedirect />} />
        <Route path="/auth" element={<AuthProbe />} />
      </Routes>,
      { route: "/auth/v1/verify" },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Request New Reset Link/i }));
    await waitFor(() => expect(screen.getByText(/auth-probe \?mode=forgot/)).toBeTruthy());
  });
});

describe("buildSupabaseVerifyRedirectUrl edge cases", () => {
  it("returns null for missing or malformed input", () => {
    expect(buildSupabaseVerifyRedirectUrl("https://khadayataonline.com/auth/v1/verify", undefined)).toBeNull();
    expect(buildSupabaseVerifyRedirectUrl("https://khadayataonline.com/auth/v1/verify", "   ")).toBeNull();
    expect(buildSupabaseVerifyRedirectUrl("not a url", "https://khadayataonline.com/supabase")).toBeNull();
  });
});

describe("buildResetActionUrl edge cases", () => {
  it("builds direct /auth/v1/verify?token_hash=...&type=signup URL when hashed_token is present", () => {
    const link = "https://khadayataonline.com/supabase/auth/v1/verify?token=x&type=signup";
    expect(buildResetActionUrl({ action_link: link, hashed_token: "h+1" }, "signup", "https://khadayataonline.com")).toBe(
      "https://khadayataonline.com/auth/v1/verify?token_hash=h%2B1&type=signup",
    );
  });

  it("falls back to action_link for signup when hashed_token is absent", () => {
    const link = "https://khadayataonline.com/supabase/auth/v1/verify?token=x&type=signup";
    expect(buildResetActionUrl({ action_link: link }, "signup", "https://khadayataonline.com")).toBe(link);
  });

  it("falls back to the safe /reset-password page when no link data exists", () => {
    expect(buildResetActionUrl({}, "recovery", "https://evil.example.com")).toBe("https://khadayataonline.com/reset-password");
  });
});

describe("Auth page signup guards (disposable and undeliverable email)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects disposable email domains client-side before calling signUp", async () => {
    const signUpSpy = vi.spyOn(supabase.auth, "signUp");
    renderApp(withToaster(<Auth />), { route: "/auth" });
    fireEvent.click(await screen.findByRole("button", { name: /Don't have an account/i }));
    fireEvent.change(screen.getByLabelText(/^First Name$/i), { target: { value: "Temp" } });
    fireEvent.change(screen.getByLabelText(/^Last Name$/i), { target: { value: "User" } });
    fireEvent.change(screen.getByLabelText(/^Email$/i), { target: { value: "temp@mailinator.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "StrongPass1!" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Temporary email not allowed/i);
    });
    expect(signUpSpy).not.toHaveBeenCalled();
  });

  it("blocks signup when verify-email returns 422 undeliverable", async () => {
    const signUpSpy = vi.spyOn(supabase.auth, "signUp");
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/functions/v1/verify-email")) {
        return Promise.resolve(
          new Response(JSON.stringify({ is_disposable: false }), {
            status: 422,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return realFetch(input, init);
    });

    renderApp(withToaster(<Auth />), { route: "/auth" });
    fireEvent.click(await screen.findByRole("button", { name: /Don't have an account/i }));
    fireEvent.change(screen.getByLabelText(/^First Name$/i), { target: { value: "Bad" } });
    fireEvent.change(screen.getByLabelText(/^Last Name$/i), { target: { value: "Box" } });
    fireEvent.change(screen.getByLabelText(/^Email$/i), { target: { value: "badbox@permanent-domain.org" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "StrongPass1!" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Email address not accepted/i);
    });
    expect(signUpSpy).not.toHaveBeenCalled();
  });
});
