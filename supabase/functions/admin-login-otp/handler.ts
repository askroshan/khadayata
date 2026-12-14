import { buildEmailHtml, pickInviteeName } from "../send-email/templates.ts";
import { sendTransactionalEmail } from "../send-email/provider.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export interface AdminLoginOtpDeps {
  env: (key: string) => string | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createClient: (url: string, key: string, options?: any) => any;
  sendEmail: typeof sendTransactionalEmail;
  now?: () => number;
  generateOtp?: () => string;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function generateSixDigitOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

export async function handleAdminLoginOtp(
  req: Request,
  deps: AdminLoginOtpDeps,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse({ error: "Missing authorization token" }, 401);
    }

    const supabaseUrl = deps.env("SUPABASE_URL") ?? "";
    const serviceKey = deps.env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const adminClient = deps.createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userRes, error: userErr } = await adminClient.auth.getUser(token);
    if (userErr || !userRes?.user) {
      return jsonResponse({ error: "Invalid or expired session" }, 401);
    }
    const user = userRes.user;

    // Check if caller holds Global Admin role
    const { data: isGlobalAdmin, error: roleErr } = await adminClient.rpc("has_role", {
      _user_id: user.id,
      _role: "Global Admin",
    });
    if (roleErr) {
      return jsonResponse({ error: "Failed to check admin role" }, 500);
    }

    if (!isGlobalAdmin) {
      return jsonResponse({ required: false, verified: true });
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    const nowFn = deps.now ?? (() => Date.now());

    if (action === "send") {
      if (!user.email) {
        return jsonResponse({ error: "Admin account has no email address" }, 400);
      }

      const code = (deps.generateOtp ?? generateSixDigitOtp)();
      const codeHash = await sha256Hex(`${user.id}:${code}`);
      const expiresAt = new Date(nowFn() + OTP_TTL_MS).toISOString();

      // Invalidate any previous unverified OTPs for this user
      await adminClient
        .from("admin_login_otps")
        .delete()
        .eq("user_id", user.id)
        .is("verified_at", null);

      const { error: insertErr } = await adminClient.from("admin_login_otps").insert({
        user_id: user.id,
        code_hash: codeHash,
        expires_at: expiresAt,
      });
      if (insertErr) {
        return jsonResponse({ error: "Failed to create OTP challenge" }, 500);
      }

      const { data: member } = await adminClient
        .from("members")
        .select("first_name, last_name")
        .eq("user_id", user.id)
        .maybeSingle();

      const greetingName = pickInviteeName(
        member,
        user.user_metadata as { first_name?: string; last_name?: string },
      );
      const { subject, html } = buildEmailHtml("admin_login_otp", {
        name: greetingName,
        otp_code: code,
        expires_minutes: "10",
      });

      const acumbamailAuthToken = deps.env("ACUMBAMAIL_AUTH_TOKEN") ?? "";
      const emailitKey = deps.env("EMAILIT_API_KEY") ?? "";
      const fromEmail = deps.env("EMAIL_FROM") ?? "KhadayataOnline <noreply@khadayataonline.com>";
      const isLocalSupabase =
        supabaseUrl.includes("127.0.0.1") ||
        supabaseUrl.includes("localhost") ||
        supabaseUrl.includes("http://kong:");

      if (!acumbamailAuthToken && !emailitKey) {
        if (isLocalSupabase) {
          console.log(
            `[admin-login-otp] Local dev without email provider keys; bypassing OTP for ${user.email} (code=${code})`,
          );
          return jsonResponse({ required: false, verified: true, local_dev_bypass: true });
        }
        return jsonResponse(
          { error: "Email delivery is not configured (missing ACUMBAMAIL_AUTH_TOKEN and EMAILIT_API_KEY)" },
          500,
        );
      }

      const delivery = await deps.sendEmail(
        {
          fromName: "KhadayataOnline",
          fromEmail,
          to: [user.email],
          subject,
          html,
          category: "admin_login_otp",
        },
        {
          acumbamailAuthToken,
          emailitApiKey: emailitKey,
          timeoutMs: 30000,
          // Never block a known Global Admin's 2FA login OTP on external EmailIT verification
          requireVerification: false,
        },
      );

      if (!delivery.ok) {
        return jsonResponse(
          {
            error: `Failed to send OTP email (${delivery.status}): ${JSON.stringify(delivery.details ?? delivery.error)}`,
          },
          502,
        );
      }

      return jsonResponse({
        required: true,
        sent: true,
        email: user.email,
        provider: delivery.provider,
        fallback_used: delivery.fallbackUsed,
      });
    }

    if (action === "verify") {
      const code = String(body?.code ?? "").replace(/\D/g, "").slice(0, 6);
      if (!/^\d{6}$/.test(code)) {
        return jsonResponse({ error: "Please enter a valid 6-digit verification code" }, 400);
      }

      const { data: challenge, error: fetchErr } = await adminClient
        .from("admin_login_otps")
        .select("id, code_hash, expires_at, attempts")
        .eq("user_id", user.id)
        .is("verified_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (fetchErr || !challenge) {
        return jsonResponse(
          { error: "No active verification code found. Please request a new code." },
          400,
        );
      }

      if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
        return jsonResponse(
          { error: "Too many failed attempts. Please request a new code." },
          429,
        );
      }

      if (nowFn() >= Date.parse(challenge.expires_at)) {
        return jsonResponse(
          { error: "Verification code has expired. Please request a new code." },
          400,
        );
      }

      const expectedHash = await sha256Hex(`${user.id}:${code}`);
      if (expectedHash !== challenge.code_hash) {
        await adminClient
          .from("admin_login_otps")
          .update({ attempts: challenge.attempts + 1 })
          .eq("id", challenge.id);
        return jsonResponse({ error: "Invalid verification code. Please try again." }, 400);
      }

      await adminClient
        .from("admin_login_otps")
        .update({ verified_at: new Date(nowFn()).toISOString() })
        .eq("id", challenge.id);

      return jsonResponse({ required: true, verified: true });
    }

    return jsonResponse({ error: "Unsupported action" }, 400);
  } catch (err) {
    console.error("admin-login-otp error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
