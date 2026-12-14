export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const EASIFY_BASE = "https://backend.easify.app/api/v2";

export interface SendSmsCampaignDeps {
  env: (key: string) => string | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createClient: (url: string, key: string, options?: Record<string, unknown>) => any;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export async function handleSendSmsCampaign(
  req: Request,
  deps: SendSmsCampaignDeps,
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

  /** Override via EASIFY_FROM_NUMBER secret (E.164 or digits). Default legacy DID. */
  const easifyFrom = (env("EASIFY_FROM_NUMBER") ?? "19723710001").replace(/^\+/, "");

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = env("SUPABASE_URL") ?? "";
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const anonKey = env("SUPABASE_ANON_KEY") ?? "";
    const easifyToken = env("EASIFY_API_TOKEN");

    if (!easifyToken) {
      return new Response(
        JSON.stringify({ error: "SMS not configured. Add EASIFY_API_TOKEN secret." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: isAdmin } = await adminClient.rpc("has_role", {
      _user_id: user.id,
      _role: "Global Admin",
    });
    if (!isAdmin) {
      return new Response(JSON.stringify({ error: "Forbidden: Global Admin only" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { message, group_id, campaign_name } = await req.json();
    if (!message || !group_id) {
      return new Response(JSON.stringify({ error: "message and group_id are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: senderMember } = await adminClient
      .from("members")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

    const campaignPayload = {
      from_number: easifyFrom,
      group_id,
      message,
      campaign_name: campaign_name ?? `Blast ${new Date().toISOString()}`,
      media: "",
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const easifyResponse = await fetchImpl(`${EASIFY_BASE}/sms/campaign/send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${easifyToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(campaignPayload),
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));

    const easifyText = await easifyResponse.text();
    let easifyResult: Record<string, unknown> = {};
    try {
      easifyResult = easifyText ? JSON.parse(easifyText) : {};
    } catch {
      return new Response(
        JSON.stringify({
          error: "Easify campaign error",
          details: { status: easifyResponse.status, body: easifyText.slice(0, 500) },
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const success = easifyResponse.ok;

    await adminClient.from("sms_messages").insert({
      recipient_phone: `group:${group_id}`,
      recipient_member_id: null,
      body: message,
      status: success ? "sent" : "failed",
      provider: "easify",
      provider_sid: easifyResult?.campaign_id ?? easifyResult?.id ?? null,
      error: success ? null : JSON.stringify(easifyResult),
      sent_by: senderMember?.id ?? null,
      sent_at: success ? new Date().toISOString() : null,
    });

    if (!success) {
      return new Response(
        JSON.stringify({ error: "Easify campaign error", details: easifyResult }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({ success: true, result: easifyResult }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}
