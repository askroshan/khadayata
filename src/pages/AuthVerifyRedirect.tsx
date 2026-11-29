import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import PublicLayout from "@/components/PublicLayout";
import SEOMeta from "@/components/SEOMeta";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { buildSupabaseVerifyRedirectUrl } from "@/lib/auth-verify-redirect";

/**
 * Handles both:
 * 1. Direct `token_hash` signup/recovery verification links sent by
 *    `send-reset-email` (`/auth/v1/verify?token_hash=...&type=signup`).
 * 2. Legacy GoTrue `/auth/v1/verify?token=...` links that hit the SPA origin
 *    without the `/supabase` reverse-proxy prefix, forwarding them to
 *    `${VITE_SUPABASE_URL}/auth/v1/verify` instead of 404ing.
 */
export default function AuthVerifyRedirect() {
  const navigate = useNavigate();
  const location = useLocation();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(location.search || window.location.search);
    const tokenHash = params.get("token_hash")?.trim();
    const type = params.get("type")?.trim();

    if (tokenHash && type === "recovery") {
      navigate(
        `/reset-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`,
        { replace: true },
      );
      return;
    }

    if (tokenHash && type === "signup") {
      void supabase.auth
        .verifyOtp({ token_hash: tokenHash, type: "signup" })
        .then(({ error }) => {
          if (cancelled) return;
          if (error) {
            setErrorMessage(
              error.message ||
                "This verification link has expired or has already been used. Try signing in with your email and password.",
            );
            return;
          }
          navigate("/dashboard", { replace: true });
        });
      return () => {
        cancelled = true;
      };
    }

    const target = buildSupabaseVerifyRedirectUrl(
      window.location.href,
      import.meta.env.VITE_SUPABASE_URL,
    );
    if (target) {
      window.location.replace(target);
      return;
    }

    const legacyToken = params.get("token")?.trim();
    if (type === "recovery" && legacyToken) {
      navigate(
        `/reset-password?token_hash=${encodeURIComponent(legacyToken)}&type=recovery`,
        { replace: true },
      );
    }

    return () => {
      cancelled = true;
    };
  }, [location.search, navigate]);

  return (
    <PublicLayout title="Verifying Link">
      <SEOMeta title="Verifying Link" noIndex={true} />
      <div className="flex min-h-[60vh] items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md shadow-elevated">
          <CardContent className="py-12 text-center">
            <Lock className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
            <p className="font-display font-semibold text-lg">
              {errorMessage ? "Verification Link Issue" : "Verifying your link"}
            </p>
            <p className="text-sm text-muted-foreground mt-1">
              {errorMessage ??
                "Redirecting you to complete your request. If nothing happens, use the button below."}
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button
                className="gradient-hero text-primary-foreground"
                onClick={() => navigate(errorMessage ? "/auth" : "/auth?mode=forgot")}
              >
                {errorMessage ? "Go to Sign In" : "Request New Reset Link"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </PublicLayout>
  );
}
