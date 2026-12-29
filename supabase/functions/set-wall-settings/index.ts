import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_MESSAGE = 300;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function secretEquals(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "bad_request" }, 405);

  const configured = Deno.env.get("WALL_OWNER_KEY");
  if (!configured) return json({ ok: false, error: "not_configured" }, 500);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }

  const ownerKey = typeof body.ownerKey === "string" ? body.ownerKey : "";
  if (!secretEquals(ownerKey, configured)) return json({ ok: false, error: "forbidden" }, 403);

  if (typeof body.postingPaused !== "boolean") {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
  if (rawMessage.length > MAX_MESSAGE) {
    return json({ ok: false, error: "message_too_long" }, 200);
  }
  const message = rawMessage || null;

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data, error } = await admin
    .from("wall_settings")
    .upsert({
      id: true,
      posting_paused: body.postingPaused,
      paused_message: message,
      updated_at: new Date().toISOString(),
    })
    .select("posting_paused, paused_message")
    .single();

  if (error) return json({ ok: false, error: "server_error" }, 500);

  return json({
    ok: true,
    settings: {
      postingPaused: data.posting_paused,
      pausedMessage: data.paused_message,
    },
  });
});
