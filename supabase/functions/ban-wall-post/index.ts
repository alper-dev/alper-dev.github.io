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

  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return json({ ok: false, error: "bad_request" }, 400);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: owner, error: ownerError } = await admin
    .from("wall_post_owners")
    .select("ip_hash")
    .eq("post_id", id)
    .maybeSingle();
  if (ownerError) return json({ ok: false, error: "server_error" }, 500);
  if (!owner) return json({ ok: false, error: "not_found" }, 404);

  const ipHash = owner.ip_hash;

  const { data: ownerPosts, error: ownerPostsError } = await admin
    .from("wall_post_owners")
    .select("post_id")
    .eq("ip_hash", ipHash);
  if (ownerPostsError) return json({ ok: false, error: "server_error" }, 500);
  const ids = (ownerPosts ?? []).map((row) => row.post_id);

  if (ids.length > 0) {
    const { data: postRows, error: postRowsError } = await admin
      .from("wall_posts")
      .select("id, drawing_path")
      .in("id", ids);
    if (postRowsError) return json({ ok: false, error: "server_error" }, 500);

    const paths = (postRows ?? [])
      .map((row) => row.drawing_path)
      .filter((path): path is string => Boolean(path));
    if (paths.length > 0) {
      const { error: removeError } = await admin.storage.from("wall-drawings").remove(paths);
      if (removeError) return json({ ok: false, error: "storage_delete_failed" }, 500);
    }
  }

  const { error: banError } = await admin
    .from("wall_bans")
    .upsert({ ip_hash: ipHash }, { onConflict: "ip_hash" });
  if (banError) return json({ ok: false, error: "server_error" }, 500);

  if (ids.length > 0) {
    const { error: deleteError } = await admin.from("wall_posts").delete().in("id", ids);
    if (deleteError) return json({ ok: false, error: "server_error" }, 500);
  }
  await admin.from("wall_post_events").delete().eq("ip_hash", ipHash);

  return json({ ok: true, deletedIds: ids });
});
