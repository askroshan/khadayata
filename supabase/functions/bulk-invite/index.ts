import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { ALLOWED_ROLES, MAX_BATCH, corsHeaders, handleBulkInvite } from "./handler.ts";

// Bulk-invite edge function: handles OPTIONS CORS, Authorization, ALLOWED_ROLES, emails validation, and MAX_BATCH (500).
export { ALLOWED_ROLES, MAX_BATCH };

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  return handleBulkInvite(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch: globalThis.fetch,
  });
});
