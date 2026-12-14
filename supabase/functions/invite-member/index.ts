import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { ALLOWED_ROLES, corsHeaders, handleInviteMember } from "./handler.ts";

// Handles OPTIONS CORS preflight and role-gated single member invitations via Authorization header.
export { ALLOWED_ROLES };

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  return handleInviteMember(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch: globalThis.fetch,
  });
});
