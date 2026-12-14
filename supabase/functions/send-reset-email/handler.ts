import { pickInviteeName } from "../send-email/templates.ts";
import { buildResetActionUrl, classifyGenerateLinkError, resolveSafeSiteOrigin } from "./link-utils.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

export interface SendResetEmailDeps {
  env: (key: string) => string | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createClient: (url: string, key: string, options?: Record<string, unknown>) => any;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export async function handleSendResetEmail(
  req: Request,
  deps: SendResetEmailDeps,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const {
    env,
    createClient,
    fetch: fetchImpl = globalThis.fetch,
    timeoutMs = 30000,
  } = deps;

  const supabaseUrl = env("SUPABASE_URL") ?? "";
  const serviceRoleKey = env("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  try {
    const { email, type, redirect_origin } = await req.json() as {
      email: string;
      type?: "recovery" | "signup";
      redirect_origin?: string;
    };
    console.log("send-reset-email request", { email, type });

    if (!email?.trim()) {
      return new Response(JSON.stringify({ error: "Email is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const linkType = type === "signup" ? "signup" : "recovery";
    const siteOrigin = resolveSafeSiteOrigin(
      redirect_origin ?? req.headers.get("origin") ?? env("PUBLIC_SITE_URL"),
    );
    const redirectTo = linkType === "signup"
      ? `${siteOrigin}/dashboard`
      : `${siteOrigin}/reset-password`;
    console.log("Generating link for", normalizedEmail, "type:", linkType, "origin:", siteOrigin);

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
      type: linkType,
      email: normalizedEmail,
      options: { redirectTo },
    });
    console.log("generateLink result", { hasError: !!linkErr, error: linkErr?.message });

    if (linkErr) {
      const kind = classifyGenerateLinkError(linkErr.message, linkType);
      if (kind === "user_not_found") {
        console.log("User not found for email:", normalizedEmail, "returning success (security)");
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (kind === "already_confirmed") {
        // Email already confirmed (e.g. mailer autoconfirm on): nothing to verify.
        console.log("Signup email already confirmed for:", normalizedEmail);
        return new Response(JSON.stringify({ success: true, already_confirmed: true }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      console.error("generateLink error:", linkErr.message);
      return new Response(JSON.stringify({ error: linkErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!linkData?.properties?.action_link && !linkData?.properties?.hashed_token) {
      return new Response(JSON.stringify({ error: "Failed to generate link" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userId = linkData.user?.id;
    let firstName = "Member";
    if (userId) {
      const { data: member } = await adminClient
        .from("members")
        .select("first_name, last_name")
        .eq("user_id", userId)
        .maybeSingle();
      firstName = pickInviteeName(
        member,
        linkData.user?.user_metadata as { first_name?: string; last_name?: string } | null,
      );
    }

    const template = linkType === "signup" ? "email_verification" : "password_reset";
    const varKey = linkType === "signup" ? "verification_url" : "reset_url";

    console.log("Calling send-email with template:", template, "for:", normalizedEmail);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const actionUrl = buildResetActionUrl(
      linkData.properties,
      linkType,
      siteOrigin,
    );

    const emailRes = await fetchImpl(`${supabaseUrl}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${serviceRoleKey}`,
        "Apikey": serviceRoleKey,
      },
      body: JSON.stringify({
        to: normalizedEmail,
        template,
        vars: {
          name: firstName,
          [varKey]: actionUrl,
        },
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));

    console.log("send-email response status:", emailRes.status);
    if (!emailRes.ok) {
      const errBody = await emailRes.text().catch(() => "Unknown error");
      console.error("send-email failed:", { status: emailRes.status, error: errBody });
      return new Response(JSON.stringify({ error: "Email send failed", details: errBody }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("Email sent successfully for:", normalizedEmail);
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}
