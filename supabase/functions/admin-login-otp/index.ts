import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendTransactionalEmail } from "../send-email/provider.ts";
import { corsHeaders, handleAdminLoginOtp } from "./handler.ts";

// Handles OPTIONS CORS preflight and Global Admin 2FA OTP via Authorization header.
serve((req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  return handleAdminLoginOtp(req, {
    env: (key) => Deno.env.get(key),
    createClient,
    sendEmail: sendTransactionalEmail,
  });
});
