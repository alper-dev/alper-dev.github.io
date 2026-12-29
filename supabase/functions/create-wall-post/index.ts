import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_NOTE = 500;
const MAX_NAME = 40;
const MAX_IMAGE_BYTES = 512 * 1024;
const DEFAULT_PAUSED_MESSAGE = "Posting is paused for now. Check back later.";

// Stricter: 2 posts per 10 minutes, 10 per day per IP, 100 per hour across the whole wall.
const SHORT_LIMIT = { count: 2, windowMs: 10 * 60 * 1000 };
const DAILY_LIMIT = { count: 10, windowMs: 24 * 60 * 60 * 1000 };
const GLOBAL_LIMIT = { count: 100, windowMs: 60 * 60 * 1000 };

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

function isPng(bytes: Uint8Array) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return bytes.length > sig.length && sig.every((b, i) => bytes[i] === b);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "bad_request" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: wallSettings, error: settingsError } = await admin
    .from("wall_settings")
    .select("posting_paused, paused_message")
    .eq("id", true)
    .maybeSingle();
  if (settingsError) return json({ ok: false, error: "server_error" }, 500);
  if (wallSettings?.posting_paused) {
    return json(
      {
        ok: false,
        error: "paused",
        message: wallSettings.paused_message?.trim() || DEFAULT_PAUSED_MESSAGE,
      },
      200,
    );
  }

  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }

  // Honeypot filled: pretend it worked, do nothing.
  if (typeof input.honeypot === "string" && input.honeypot.trim() !== "") {
    return json({ ok: true, post: null });
  }

  const kind = input.kind;
  if (kind !== "note" && kind !== "drawing") return json({ ok: false, error: "bad_request" }, 400);

  const tokenHash = input.tokenHash;
  if (typeof tokenHash !== "string" || !/^[0-9a-f]{64}$/.test(tokenHash)) {
    return json({ ok: false, error: "bad_request" }, 400);
  }

  let author: string | null = null;
  if (input.author != null) {
    if (typeof input.author !== "string") return json({ ok: false, error: "invalid_name" }, 200);
    const trimmed = input.author.trim();
    if (trimmed.length > MAX_NAME) return json({ ok: false, error: "invalid_name" }, 200);
    author = trimmed || null;
  }

  let noteBody: string | null = null;
  let imageBytes: Uint8Array | null = null;
  if (kind === "note") {
    if (typeof input.body !== "string") return json({ ok: false, error: "invalid_note" }, 200);
    const trimmed = input.body.trim();
    if (!trimmed || trimmed.length > MAX_NOTE) return json({ ok: false, error: "invalid_note" }, 200);
    noteBody = trimmed;
  } else {
    if (typeof input.imageBase64 !== "string" || !input.imageBase64) {
      return json({ ok: false, error: "invalid_image" }, 200);
    }
    const b64 = input.imageBase64.includes(",") ? input.imageBase64.split(",")[1] : input.imageBase64;
    try {
      const bin = atob(b64);
      imageBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) imageBytes[i] = bin.charCodeAt(i);
    } catch {
      return json({ ok: false, error: "invalid_image" }, 200);
    }
    if (!isPng(imageBytes)) return json({ ok: false, error: "invalid_image" }, 200);
    if (imageBytes.length > MAX_IMAGE_BYTES) return json({ ok: false, error: "image_too_large" }, 200);
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const ipHash = await sha256Hex(`alper-wall-ip-v1:${ip}`);

  const { data: ban, error: banError } = await admin
    .from("wall_bans")
    .select("ip_hash")
    .eq("ip_hash", ipHash)
    .maybeSingle();
  if (banError) return json({ ok: false, error: "server_error" }, 500);
  if (ban) return json({ ok: false, error: "banned" }, 200);

  const now = Date.now();
  const sinceShort = new Date(now - SHORT_LIMIT.windowMs).toISOString();
  const sinceDaily = new Date(now - DAILY_LIMIT.windowMs).toISOString();
  const sinceGlobal = new Date(now - GLOBAL_LIMIT.windowMs).toISOString();

  const [shortRes, dailyRes, globalRes] = await Promise.all([
    admin
      .from("wall_post_events")
      .select("*", { count: "exact", head: true })
      .eq("ip_hash", ipHash)
      .gte("created_at", sinceShort),
    admin
      .from("wall_post_events")
      .select("*", { count: "exact", head: true })
      .eq("ip_hash", ipHash)
      .gte("created_at", sinceDaily),
    admin
      .from("wall_post_events")
      .select("*", { count: "exact", head: true })
      .gte("created_at", sinceGlobal),
  ]);

  if (shortRes.error || dailyRes.error || globalRes.error) {
    return json({ ok: false, error: "server_error" }, 500);
  }
  if ((shortRes.count ?? 0) >= SHORT_LIMIT.count) {
    return json({ ok: false, error: "rate_limited", retry_after_minutes: 10 }, 200);
  }
  if ((dailyRes.count ?? 0) >= DAILY_LIMIT.count) {
    return json({ ok: false, error: "rate_limited", retry_after_minutes: 24 * 60 }, 200);
  }
  if ((globalRes.count ?? 0) >= GLOBAL_LIMIT.count) {
    return json({ ok: false, error: "busy" }, 200);
  }

  let drawingPath: string | null = null;
  if (kind === "drawing") {
    drawingPath = `${crypto.randomUUID()}.png`;
    const { error: uploadError } = await admin.storage
      .from("wall-drawings")
      .upload(drawingPath, imageBytes!, { contentType: "image/png", upsert: false });
    if (uploadError) return json({ ok: false, error: "server_error" }, 500);
  }

  const insert = kind === "note"
    ? { kind, body: noteBody, author, delete_hash: tokenHash }
    : { kind, drawing_path: drawingPath, author, delete_hash: tokenHash };

  const { data: post, error: insertError } = await admin
    .from("wall_posts")
    .insert(insert)
    .select("id, kind, body, drawing_path, author, created_at")
    .single();

  if (insertError) {
    if (drawingPath) await admin.storage.from("wall-drawings").remove([drawingPath]);
    return json({ ok: false, error: "server_error" }, 500);
  }

  const { error: ownerError } = await admin
    .from("wall_post_owners")
    .insert({ post_id: post.id, ip_hash: ipHash });
  if (ownerError) {
    await admin.from("wall_posts").delete().eq("id", post.id);
    if (drawingPath) await admin.storage.from("wall-drawings").remove([drawingPath]);
    return json({ ok: false, error: "server_error" }, 500);
  }

  await admin.from("wall_post_events").insert({ ip_hash: ipHash });

  return json({ ok: true, post });
});
