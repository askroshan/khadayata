import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, handleSendEmail } from "./handler.ts";

// Handles OPTIONS CORS preflight and template-based transactional email delivery.
export { corsHeaders };

Deno.serve((req: Request) =>
  handleSendEmail(req, {
    env: (key) => Deno.env.get(key),
    fetch: globalThis.fetch,
  })
);
