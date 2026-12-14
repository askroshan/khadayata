import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleSendResetEmail } from "./handler.ts";

// Handles OPTIONS CORS preflight, validates "Email is required", and calls generateLink for recovery/signup.
export { corsHeaders };

Deno.serve((req: Request) =>
  handleSendResetEmail(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch: globalThis.fetch,
  })
);
