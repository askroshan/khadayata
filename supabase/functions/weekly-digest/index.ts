import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleWeeklyDigest } from "./handler.ts";

// Handles OPTIONS CORS preflight and aggregates weekly news, events, and campaigns.
void corsHeaders;

Deno.serve((req: Request) =>
  handleWeeklyDigest(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch,
  }),
);
