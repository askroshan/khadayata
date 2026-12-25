import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { User, Session } from "@supabase/supabase-js";
import {
  clearAdminOtpVerifiedInSession,
  isValidOtpCode,
  markAdminOtpVerifiedInSession,
} from "@/lib/admin-otp";
import {
  abandonOpenMasquerade,
  beginMasquerade,
  discardMasqueradeOnSignOut,
  endMasquerade,
  syncMasqueradeState,
  type BannerState,
  type MasqueradeDeps,
  type MasqueradeInvokeData,
} from "@/lib/masquerade";
import {
  DUPLICATE_SIGNUP_MESSAGE,
  isDuplicateSignup,
  normalizeSignupEmail,
} from "@/lib/signup-uniqueness";
import {
  appLogger,
  extractSafeErrorAttributes,
  setSentryUser,
} from "@/lib/sentry-logging";
import { appMetrics } from "@/lib/sentry-metrics";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  pendingAdminOtp: boolean;
  signUp: (
    email: string,
    password: string,
    profile?: { firstName?: string; lastName?: string },
  ) => Promise<{ error: Error | null }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null; otpRequired?: boolean }>;
  verifyAdminOtp: (code: string) => Promise<{ error: Error | null }>;
  resendAdminOtp: () => Promise<{ error: Error | null }>;
  cancelAdminOtp: () => Promise<void>;
  signOut: () => Promise<void>;
  masquerade: BannerState;
  startMasquerade: (targetUserId: string, targetLabel: string) => Promise<{ error: Error | null }>;
  stopMasquerade: () => Promise<{ error: Error | null }>;
  abandonMasquerade: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function asInvokeData(value: unknown): MasqueradeInvokeData {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as MasqueradeInvokeData;
}

/** supabase-js leaves non-2xx JSON on FunctionsHttpError.context, not on data. */
async function readMasqueradeInvokeData(data: unknown, error: unknown): Promise<MasqueradeInvokeData> {
  const parsed = asInvokeData(data);
  if (parsed) return parsed;
  const context = error && typeof error === "object" && "context" in error
    ? (error as { context?: unknown }).context
    : undefined;
  if (context instanceof Response) {
    const body = await context.clone().json().catch(() => null);
    return asInvokeData(body);
  }
  return asInvokeData(context);
}

function masqueradeDeps(): MasqueradeDeps {
  return {
    storage: localStorage,
    getSession: async () => {
      const { data } = await supabase.auth.getSession();
      return {
        userId: data.session?.user?.id ?? null,
        accessToken: data.session?.access_token ?? null,
        refreshToken: data.session?.refresh_token ?? null,
      };
    },
    invoke: async (body) => {
      const { data, error } = await supabase.functions.invoke("masquerade", { body });
      const payload = await readMasqueradeInvokeData(data, error);
      return { data: payload, error: error ? { message: error.message } : null };
    },
    verifyOtp: async (args) => {
      const { error } = await supabase.auth.verifyOtp(args);
      return { error: error ? { message: error.message } : null };
    },
    setSession: async (tokens) => {
      const { error } = await supabase.auth.setSession(tokens);
      return { error: error ? { message: error.message } : null };
    },
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingAdminOtp, setPendingAdminOtp] = useState(false);
  const [checkingAdminOtp, setCheckingAdminOtp] = useState(false);
  const [masquerade, setMasquerade] = useState<BannerState>({ active: false });

  useEffect(() => {
    const applySession = (event: string, next: Session | null) => {
      setSession(next);
      setUser(next?.user ?? null);
      setSentryUser(next?.user?.id ?? null);
      const signedOut = event === "SIGNED_OUT" || (event === "GET_SESSION" && !next);
      if (next || signedOut) {
        setMasquerade(syncMasqueradeState(next?.user?.id ?? null, localStorage));
      }
      if (!next) setPendingAdminOtp(false);
      setLoading(false);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      applySession(event, next);
    });

    supabase.auth.getSession().then(({ data: { session: next } }) => {
      applySession("GET_SESSION", next);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signUp = async (
    email: string,
    password: string,
    profile?: { firstName?: string; lastName?: string },
  ) => {
    const normalized = normalizeSignupEmail(email);
    const firstName = profile?.firstName?.trim() ?? "";
    const lastName = profile?.lastName?.trim() ?? "";
    const { data, error } = await supabase.auth.signUp({
      email: normalized,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/dashboard`,
        ...(firstName || lastName
          ? { data: { first_name: firstName, last_name: lastName } }
          : {}),
      },
    });
    if (isDuplicateSignup({ error, user: data?.user ?? null })) {
      appLogger.warn("Signup blocked due to duplicate email", {
        "khadayata.auth.action": "signup",
        "khadayata.auth.outcome": "duplicate",
      });
      return { error: new Error(DUPLICATE_SIGNUP_MESSAGE) };
    }
    if (!error) {
      try {
        const { error: emailErr } = await supabase.functions.invoke("send-reset-email", {
          body: { email: normalized, type: "signup", redirect_origin: window.location.origin },
        });
        if (emailErr) throw emailErr;
        appLogger.info("Signup completed and verification email dispatched", {
          "khadayata.auth.action": "signup",
          "khadayata.auth.outcome": "ok",
          "khadayata.auth.email_status": "sent",
        });
      } catch (emailErr) {
        if (import.meta.env.DEV) {
          console.error("Failed to send verification email:", emailErr);
        }
        appLogger.error("Failed to dispatch signup verification email", {
          "khadayata.auth.action": "signup",
          "khadayata.auth.outcome": "error",
          "khadayata.auth.email_status": "failed",
          ...extractSafeErrorAttributes(emailErr),
        });
        return { error: new Error("Signup successful but email verification failed. Please contact support.") };
      }
    }
    return { error: error as Error | null };
  };

  const signIn = async (email: string, password: string) => {
    setCheckingAdminOtp(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        return { error: error as Error };
      }

      const signedInUser = data.user;
      if (signedInUser) {
        clearAdminOtpVerifiedInSession(signedInUser.id);
        const { data: otpData, error: otpErr } = await supabase.functions.invoke("admin-login-otp", {
          body: { action: "send" },
        });
        if (otpErr) {
          const isLocalDev =
            import.meta.env.DEV &&
            /^(https?:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?/i.test(
              import.meta.env.VITE_SUPABASE_URL ?? ""
            );
          appLogger.warn("Admin OTP dispatch failed during sign-in", {
            "khadayata.auth.action": "admin_otp_send",
            "khadayata.auth.outcome": "failed",
            "khadayata.auth.local_bypass": isLocalDev,
            ...extractSafeErrorAttributes(otpErr),
          });
          if (isLocalDev) {
            markAdminOtpVerifiedInSession(signedInUser.id);
            return { error: null, otpRequired: false };
          }
          await supabase.auth.signOut();
          return { error: new Error("Could not send admin verification code. Please try again.") };
        }
        if (otpData?.required) {
          appLogger.info("Admin OTP challenge required", {
            "khadayata.auth.action": "admin_otp_send",
            "khadayata.auth.otp_required": true,
          });
          setPendingAdminOtp(true);
          return { error: null, otpRequired: true };
        }
        markAdminOtpVerifiedInSession(signedInUser.id);
        appLogger.info("Member signed in", {
          "khadayata.auth.action": "sign_in",
          "khadayata.auth.outcome": "ok",
          "khadayata.auth.otp_required": false,
        });
        appMetrics.count("khadayata.auth.event", 1, {
          attributes: {
            "khadayata.auth.action": "sign_in",
            "khadayata.auth.outcome": "ok",
          },
        });
      }

      return { error: null, otpRequired: false };
    } finally {
      setCheckingAdminOtp(false);
    }
  };

  const verifyAdminOtp = async (code: string) => {
    if (!isValidOtpCode(code)) {
      appLogger.warn("Admin OTP rejected locally for invalid format", {
        "khadayata.auth.action": "admin_otp_verify",
        "khadayata.auth.outcome": "invalid_format",
      });
      return { error: new Error("Please enter a valid 6-digit verification code.") };
    }
    const { data, error } = await supabase.functions.invoke("admin-login-otp", {
      body: { action: "verify", code },
    });
    if (error || !data?.verified) {
      appLogger.warn("Admin OTP verification failed", {
        "khadayata.auth.action": "admin_otp_verify",
        "khadayata.auth.outcome": "failed",
        ...extractSafeErrorAttributes(error),
      });
      const msg = (data as { error?: string } | null)?.error ?? error?.message ?? "Invalid verification code.";
      return { error: new Error(msg) };
    }
    if (user) {
      markAdminOtpVerifiedInSession(user.id);
    }
    appLogger.info("Admin OTP verified", {
      "khadayata.auth.action": "admin_otp_verify",
      "khadayata.auth.outcome": "verified",
    });
    appMetrics.count("khadayata.auth.event", 1, {
      attributes: {
        "khadayata.auth.action": "admin_otp_verify",
        "khadayata.auth.outcome": "verified",
      },
    });
    setPendingAdminOtp(false);
    return { error: null };
  };

  const resendAdminOtp = async () => {
    const { error } = await supabase.functions.invoke("admin-login-otp", {
      body: { action: "send" },
    });
    if (error) {
      return { error: new Error("Failed to resend verification code. Please try again.") };
    }
    return { error: null };
  };

  const cancelAdminOtp = async () => {
    if (user) clearAdminOtpVerifiedInSession(user.id);
    setPendingAdminOtp(false);
    await supabase.auth.signOut();
  };

  const signOut = async () => {
    discardMasqueradeOnSignOut(localStorage);
    setMasquerade({ active: false });
    if (user) clearAdminOtpVerifiedInSession(user.id);
    setPendingAdminOtp(false);
    await supabase.auth.signOut();
  };

  const startMasquerade = async (targetUserId: string, targetLabel: string) => {
    try {
      const result = await beginMasquerade(masqueradeDeps(), targetUserId, targetLabel);
      if (result.error) {
        appLogger.warn("Admin masquerade start failed", {
          "khadayata.masquerade.action": "start",
          "khadayata.masquerade.outcome": "error",
          "khadayata.masquerade.target_user_id": targetUserId.trim(),
        });
        const { data } = await supabase.auth.getSession();
        setMasquerade(syncMasqueradeState(data.session?.user?.id ?? null, localStorage));
        return { error: new Error(result.error) };
      }
      appLogger.info("Admin masquerade started", {
        "khadayata.masquerade.action": "start",
        "khadayata.masquerade.outcome": "ok",
        "khadayata.masquerade.target_user_id": targetUserId.trim(),
      });
      setMasquerade(syncMasqueradeState(targetUserId.trim(), localStorage));
      return { error: null };
    } catch (err) {
      appLogger.error("Admin masquerade start threw", {
        "khadayata.masquerade.action": "start",
        "khadayata.masquerade.outcome": "exception",
        ...extractSafeErrorAttributes(err),
      });
      return { error: err instanceof Error ? err : new Error("Could not start masquerade.") };
    }
  };

  const stopMasquerade = async () => {
    try {
      const result = await endMasquerade(masqueradeDeps());
      const level = result.error ? "warn" : "info";
      appLogger[level]("Admin masquerade stopped", {
        "khadayata.masquerade.action": "stop",
        "khadayata.masquerade.outcome": result.error ? "error" : "ok",
      });
      const { data } = await supabase.auth.getSession();
      setMasquerade(syncMasqueradeState(data.session?.user?.id ?? null, localStorage));
      return { error: result.error ? new Error(result.error) : null };
    } catch (err) {
      appLogger.error("Admin masquerade stop threw", {
        "khadayata.masquerade.action": "stop",
        "khadayata.masquerade.outcome": "exception",
        ...extractSafeErrorAttributes(err),
      });
      return { error: err instanceof Error ? err : new Error("Could not switch back to your admin account.") };
    }
  };

  const abandonMasquerade = async () => {
    try {
      await abandonOpenMasquerade(masqueradeDeps(), true);
    } catch {
      // Closing a leftover audit row must not block the admin session.
    }
  };

  const isOtpGated = pendingAdminOtp || checkingAdminOtp;
  const effectiveUser = isOtpGated ? null : user;
  const effectiveSession = isOtpGated ? null : session;

  return (
    <AuthContext.Provider
      value={{
        user: effectiveUser,
        session: effectiveSession,
        loading,
        pendingAdminOtp,
        signUp,
        signIn,
        verifyAdminOtp,
        resendAdminOtp,
        cancelAdminOtp,
        signOut,
        masquerade,
        startMasquerade,
        stopMasquerade,
        abandonMasquerade,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
