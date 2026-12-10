import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  decideAbandon,
  decideMasqueradeAction,
  decideStart,
  decideStop,
  isMasqueradeUserId,
  masqueradeEndUpdate,
  masqueradeSessionInsert,
  publicStartResponse,
} from "./policy.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse({ error: "Missing authorization token" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userRes, error: userErr } = await adminClient.auth.getUser(token);
    if (userErr || !userRes?.user) {
      return jsonResponse({ error: "Invalid or expired session" }, 401);
    }
    const caller = userRes.user;

    const { data: isGlobalAdmin, error: roleErr } = await adminClient.rpc("has_role", {
      _user_id: caller.id,
      _role: "Global Admin",
    });
    if (roleErr) {
      return jsonResponse({ error: "Failed to check admin role" }, 500);
    }
    if (!isGlobalAdmin) {
      return jsonResponse({ error: "Only a Global Admin can masquerade." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = decideMasqueradeAction(body?.action);

    if (action === "start") {
      const targetUserId = typeof body?.target_user_id === "string" ? body.target_user_id : "";
      const trimmedTarget = targetUserId.trim();
      let targetExists = false;
      let targetIsGlobalAdmin = false;
      let targetEmail: string | null = null;
      let hasOpenSession = false;

      if (isMasqueradeUserId(trimmedTarget) && trimmedTarget !== caller.id) {
        const { data: openRows, error: openErr } = await adminClient
          .from("masquerade_sessions")
          .select("id")
          .eq("admin_user_id", caller.id)
          .is("ended_at", null)
          .limit(1);
        if (openErr) return jsonResponse({ error: "Failed to check open masquerade" }, 500);
        hasOpenSession = (openRows?.length ?? 0) > 0;

        if (!hasOpenSession) {
          const { data: targetData, error: targetErr } = await adminClient.auth.admin.getUserById(trimmedTarget);
          const targetUser = targetErr ? null : targetData?.user ?? null;
          targetExists = Boolean(targetUser);
          targetEmail = targetUser?.email ?? null;
          if (targetUser) {
            const { data: targetRole, error: targetRoleErr } = await adminClient.rpc("has_role", {
              _user_id: targetUser.id,
              _role: "Global Admin",
            });
            if (targetRoleErr) return jsonResponse({ error: "Failed to check target role" }, 500);
            targetIsGlobalAdmin = Boolean(targetRole);
          }
        }
      }

      const decision = decideStart({
        callerIsGlobalAdmin: true,
        callerUserId: caller.id,
        targetUserId,
        targetExists,
        targetIsGlobalAdmin,
        targetEmail,
        hasOpenSession,
      });
      if (!decision.allow) return jsonResponse({ error: decision.error }, decision.status);

      const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
        type: "magiclink",
        email: decision.targetEmail,
      });
      const tokenHash = linkData?.properties?.hashed_token?.trim() ?? "";
      if (linkErr || !tokenHash) return jsonResponse({ error: "Could not start masquerade." }, 500);

      const { data: inserted, error: insertErr } = await adminClient
        .from("masquerade_sessions")
        .insert(masqueradeSessionInsert(caller.id, decision.targetUserId))
        .select("id")
        .single();
      if (insertErr || !inserted?.id) return jsonResponse({ error: "Could not record masquerade." }, 500);

      return jsonResponse(publicStartResponse(inserted.id, tokenHash));
    }

    if (action === "stop") {
      const masqueradeId = typeof body?.masquerade_id === "string" ? body.masquerade_id : "";
      let sessionFound = false;
      let sessionAdminUserId: string | null = null;
      let sessionOpen = false;
      const trimmedId = masqueradeId.trim();
      if (isMasqueradeUserId(trimmedId)) {
        const { data: row, error: rowErr } = await adminClient
          .from("masquerade_sessions")
          .select("id, admin_user_id, ended_at")
          .eq("id", trimmedId)
          .maybeSingle();
        if (rowErr) return jsonResponse({ error: "Failed to load masquerade" }, 500);
        sessionFound = Boolean(row);
        sessionAdminUserId = row?.admin_user_id ?? null;
        sessionOpen = Boolean(row && row.ended_at == null);
      }
      const decision = decideStop({
        callerIsGlobalAdmin: true,
        callerUserId: caller.id,
        masqueradeId,
        sessionFound,
        sessionAdminUserId,
        sessionOpen,
      });
      if (!decision.allow) return jsonResponse({ error: decision.error }, decision.status);
      if (!decision.alreadyEnded) {
        const { error: updateErr } = await adminClient
          .from("masquerade_sessions")
          .update(masqueradeEndUpdate(new Date().toISOString(), "switch_back"))
          .eq("id", decision.masqueradeId)
          .is("ended_at", null);
        if (updateErr) return jsonResponse({ error: "Could not record switch-back." }, 500);
      }
      return jsonResponse({ ok: true });
    }

    if (action === "abandon") {
      const decision = decideAbandon(true);
      if (!decision.allow) return jsonResponse({ error: decision.error }, decision.status);
      const { error: updateErr } = await adminClient
        .from("masquerade_sessions")
        .update(masqueradeEndUpdate(new Date().toISOString(), "abandon"))
        .eq("admin_user_id", caller.id)
        .is("ended_at", null);
      if (updateErr) return jsonResponse({ error: "Could not close open masquerade sessions." }, 500);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Unknown masquerade action." }, 400);
  } catch {
    return jsonResponse({ error: "Masquerade request failed." }, 500);
  }
});
