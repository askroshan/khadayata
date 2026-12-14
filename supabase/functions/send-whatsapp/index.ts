import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, handleSendWhatsapp } from "./handler.ts";

// Handles OPTIONS CORS preflight, Authorization + Global Admin role verification,
// requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID ("WhatsApp API not configured"),
// and validates "template_id and recipient_phone required".
void corsHeaders;

Deno.serve((req) =>
  handleSendWhatsapp(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    fetch,
  }),
);
