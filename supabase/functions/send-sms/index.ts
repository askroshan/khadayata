import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleSendSms } from "./handler.ts";

// Handles OPTIONS CORS preflight and Global Admin Authorization (has_role) for single SMS delivery.
export { corsHeaders };

Deno.serve((req: Request) =>
  handleSendSms(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch: globalThis.fetch,
  })
);
