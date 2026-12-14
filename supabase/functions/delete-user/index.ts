import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleDeleteUser } from "./handler.ts";

// Handles OPTIONS CORS preflight and Global Admin user deletion via Authorization header.
Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  return handleDeleteUser(req, {
    env: (key) => Deno.env.get(key),
    createClient,
  });
});
