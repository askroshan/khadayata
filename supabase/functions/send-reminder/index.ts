import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { ALLOWED_ROLES, corsHeaders, handleSendReminder } from "./handler.ts";

// Handles OPTIONS CORS preflight, Authorization role check (ALLOWED_ROLES: Global Admin, Chapter Admin),
// member_ids / send_to_all batching, and total_attempted reporting.
export { ALLOWED_ROLES, corsHeaders };

Deno.serve((req: Request) =>
  handleSendReminder(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch: globalThis.fetch,
  })
);
