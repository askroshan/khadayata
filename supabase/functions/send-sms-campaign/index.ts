import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleSendSmsCampaign } from "./handler.ts";

// Handles OPTIONS CORS preflight and Global Admin Authorization (has_role) for Easify SMS campaign blasts (EASIFY_API_TOKEN, EASIFY_FROM_NUMBER).
export { corsHeaders };

Deno.serve((req: Request) =>
  handleSendSmsCampaign(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch: globalThis.fetch,
  })
);
