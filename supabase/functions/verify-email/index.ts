import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { verifyEmailDeliverability } from "../send-email/provider.ts";
import { corsHeaders, handleVerifyEmail } from "./handler.ts";

// Handles OPTIONS CORS preflight and email deliverability verification.
void corsHeaders;

Deno.serve((req: Request) =>
  handleVerifyEmail(req, {
    env: (key) => Deno.env.get(key),
    verifyEmailDeliverability,
  }),
);
