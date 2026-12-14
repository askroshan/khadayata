import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, handleSitemap } from "./handler.ts";

// Handles OPTIONS CORS preflight and emits application/xml urlset / sitemapindex responses.
void corsHeaders;

Deno.serve((req: Request) =>
  handleSitemap(req, {
    env: (key) => Deno.env.get(key),
    createClient,
  }),
);
