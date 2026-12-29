import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  let id: string;
  let token: string | null = null;
  let ownerKey: string | null = null;
  try {
    const body = await req.json();
    id = body.id;
    if (typeof body.token === "string" && body.token) token = body.token;
    if (typeof body.ownerKey === "string" && body.ownerKey) ownerKey = body.ownerKey;
  } catch {
    return json({ error: "bad request" }, 400);
  }
  if (typeof id !== "string" || !id || (!token && !ownerKey)) {
    return json({ error: "bad request" }, 400);
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: post, error: findError } = await admin
    .from("wall_posts")
    .select("id, drawing_path, delete_hash")
    .eq("id", id)
    .maybeSingle();

  if (findError) return json({ error: "lookup failed" }, 500);
  if (!post) return json({ error: "forbidden" }, 403);

  let allowed = false;
  if (token && post.delete_hash) {
    const hash = await sha256Hex(token);
    if (hash.length === post.delete_hash.length) {
      let diff = 0;
      for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ post.delete_hash.charCodeAt(i);
      allowed = diff === 0;
    }
  }
  if (!allowed && ownerKey) {
    const configured = Deno.env.get("WALL_OWNER_KEY");
    if (configured && configured.length === ownerKey.length) {
      let diff = 0;
      for (let i = 0; i < configured.length; i++) {
        diff |= configured.charCodeAt(i) ^ ownerKey.charCodeAt(i);
      }
      allowed = diff === 0;
    }
  }
  if (!allowed) return json({ error: "forbidden" }, 403);

  if (post.drawing_path) {
    const { error } = await admin.storage.from("wall-drawings").remove([post.drawing_path]);
    if (error) return json({ error: "storage delete failed" }, 500);
  }

  const { error: deleteError } = await admin.from("wall_posts").delete().eq("id", id);
  if (deleteError) return json({ error: "delete failed" }, 500);

  return json({ ok: true });
});
