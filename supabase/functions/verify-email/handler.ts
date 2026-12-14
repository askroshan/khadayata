export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

export interface VerifyEmailResult {
  allowed: boolean;
  score?: number;
  risk?: string;
  result?: string;
  isDisposable?: boolean;
  reason?: string;
}

export interface VerifyEmailOptions {
  acumbamailAuthToken: string;
  emailitApiKey: string;
  minConfidenceScore: number;
  verificationMode: "fast" | "full";
  timeoutMs: number;
}

export interface VerifyEmailDeps {
  env: (key: string) => string | undefined;
  verifyEmailDeliverability: (
    email: string,
    options: VerifyEmailOptions,
  ) => Promise<VerifyEmailResult>;
}

export async function handleVerifyEmail(
  req: Request,
  deps: VerifyEmailDeps,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    if (!email) {
      return new Response(
        JSON.stringify({ allowed: false, error: "email is required" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const minScoreEnv = Number(
      deps.env("EMAIL_MIN_CONFIDENCE_SCORE") ?? "80",
    );
    const minConfidenceScore = Number.isFinite(minScoreEnv) ? minScoreEnv : 80;
    const verificationMode =
      deps.env("EMAIL_VERIFICATION_MODE") === "full" ? "full" : "fast";

    const verification = await deps.verifyEmailDeliverability(email, {
      acumbamailAuthToken: deps.env("ACUMBAMAIL_AUTH_TOKEN") ?? "",
      emailitApiKey: deps.env("EMAILIT_API_KEY") ?? "",
      minConfidenceScore,
      verificationMode,
      timeoutMs: 15000,
    });

    return new Response(
      JSON.stringify({
        allowed: verification.allowed,
        score: verification.score,
        risk: verification.risk,
        result: verification.result,
        is_disposable: verification.isDisposable ?? false,
        reason: verification.reason,
      }),
      {
        status: verification.allowed ? 200 : 422,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ allowed: false, error: (err as Error).message }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
}
