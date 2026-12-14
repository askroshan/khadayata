import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleGenerateGlobalId } from "./handler.ts";

// Handles OPTIONS CORS preflight, Authorization, and minting global_id via generate_global_id RPC using country, state, and city codes.
Deno.serve((req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  return handleGenerateGlobalId(req, {
    env: (key) => Deno.env.get(key),
    createClient,
  });
});
