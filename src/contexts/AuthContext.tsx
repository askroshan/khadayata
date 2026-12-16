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
      return { error: new Error(DUPLICATE_SIGNUP_MESSAGE) };
    }
    if (!error) {
      try {
        const { error: emailErr } = await supabase.functions.invoke("send-reset-email", {
          body: { email: normalized, type: "signup", redirect_origin: window.location.origin },
        });
        if (emailErr) throw emailErr;
      } catch (emailErr) {
        console.error("Failed to send verification email:", emailErr);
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
          if (isLocalDev) {
            markAdminOtpVerifiedInSession(signedInUser.id);
            return { error: null, otpRequired: false };
          }
          await supabase.auth.signOut();
          return { error: new Error("Could not send admin verification code. Please try again.") };
        }
        if (otpData?.required) {
          setPendingAdminOtp(true);
          return { error: null, otpRequired: true };
        }
        markAdminOtpVerifiedInSession(signedInUser.id);
      }

      return { error: null, otpRequired: false };
    } finally {
      setCheckingAdminOtp(false);
    }
  };

  const verifyAdminOtp = async (code: string) => {
    if (!isValidOtpCode(code)) {
      return { error: new Error("Please enter a valid 6-digit verification code.") };
    }
    const { data, error } = await supabase.functions.invoke("admin-login-otp", {
      body: { action: "verify", code },
    });
    if (error || !data?.verified) {
      const msg = (data as { error?: string } | null)?.error ?? error?.message ?? "Invalid verification code.";
      return { error: new Error(msg) };
    }
    if (user) {
      markAdminOtpVerifiedInSession(user.id);
    }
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
        const { data } = await supabase.auth.getSession();
        setMasquerade(syncMasqueradeState(data.session?.user?.id ?? null, localStorage));
        return { error: new Error(result.error) };
      }
      setMasquerade(syncMasqueradeState(targetUserId.trim(), localStorage));
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error("Could not start masquerade.") };
    }
  };

  const stopMasquerade = async () => {
    try {
      const result = await endMasquerade(masqueradeDeps());
      const { data } = await supabase.auth.getSession();
      setMasquerade(syncMasqueradeState(data.session?.user?.id ?? null, localStorage));
      return { error: result.error ? new Error(result.error) : null };
    } catch (err) {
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
