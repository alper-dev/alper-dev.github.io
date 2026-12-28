import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { createClient } from "@supabase/supabase-js";

type WallPost = {
  id: string;
  kind: "note" | "drawing";
  body: string | null;
  drawing_path: string | null;
  author: string | null;
  created_at: string;
};

type Props = {
  supabaseUrl: string;
  supabaseAnonKey: string;
};

const MAX_NOTE = 500;
const MAX_NAME = 40;
const CANVAS_W = 640;
const CANVAS_H = 400;
// Drawings are saved as black ink on a transparent background,
// and flipped to white in dark mode with CSS.
const INK = "#000000";
const tokenKey = (id: string) => `wall-owner:${id}`;

function newToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function Wall({ supabaseUrl, supabaseAnonKey }: Props) {
  const sb = useMemo(() => createClient(supabaseUrl, supabaseAnonKey), [supabaseUrl, supabaseAnonKey]);

  const [posts, setPosts] = useState<WallPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tab, setTab] = useState<"note" | "drawing">("note");
  const [name, setName] = useState("");
  const [hp, setHp] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [owned, setOwned] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<WallPost | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPoint = useRef<{ x: number; y: number } | null>(null);
  const [hasDrawing, setHasDrawing] = useState(false);

  const imageUrl = (path: string) =>
    `${supabaseUrl}/storage/v1/object/public/wall-drawings/${path}`;

  async function loadPosts() {
    setLoading(true);
    setLoadError(null);
    const { data, error } = await sb
      .from("wall_posts")
      .select("id, kind, body, drawing_path, author, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      setLoadError("Could not load the wall.");
    } else {
      const list = (data as WallPost[]) ?? [];
      const map: Record<string, string> = {};
      for (const p of list) {
        try {
          const t = localStorage.getItem(tokenKey(p.id));
          if (t) map[p.id] = t;
        } catch {}
      }
      setOwned(map);
      setPosts(list);
    }
    setLoading(false);
  }

  useEffect(() => {
    loadPosts();
    const channel = sb
      .channel("wall_posts_changes")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "wall_posts" },
        (payload) => {
          const post = payload.new as WallPost;
          setPosts((prev) => (prev.some((p) => p.id === post.id) ? prev : [post, ...prev]));
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "wall_posts" },
        (payload) => {
          const id = (payload.old as { id?: string }).id;
          if (id) setPosts((prev) => prev.filter((p) => p.id !== id));
        }
      )
      .subscribe();
    return () => {
      sb.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb]);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingDelete(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingDelete]);

  function clearCanvas() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    setHasDrawing(false);
  }

  useEffect(() => {
    if (tab === "drawing") clearCanvas();
  }, [tab]);

  function pointFromEvent(e: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((e.clientY - rect.top) / rect.height) * CANVAS_H,
    };
  }

  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const p = pointFromEvent(e);
    lastPoint.current = p;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
    ctx.fill();
    setHasDrawing(true);
  }

  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !lastPoint.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const p = pointFromEvent(e);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(lastPoint.current.x, lastPoint.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastPoint.current = p;
  }

  function onPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    drawingRef.current = false;
    lastPoint.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  }

  function addPost(post: WallPost) {
    setPosts((prev) => (prev.some((p) => p.id === post.id) ? prev : [post, ...prev]));
  }

  function rememberOwner(id: string, token: string) {
    try {
      localStorage.setItem(tokenKey(id), token);
    } catch {}
    setOwned((prev) => ({ ...prev, [id]: token }));
  }

  async function deletePost(post: WallPost) {
    const token = owned[post.id];
    if (!token || deleting) return;
    setPendingDelete(null);
    setDeleting(post.id);
    setDeleteError(null);
    const { data, error } = await sb.functions.invoke("delete-wall-post", {
      body: { id: post.id, token },
    });
    if (error || data?.ok !== true) {
      setDeleteError("Could not delete your post. Try again.");
    } else {
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setOwned((prev) => {
        const next = { ...prev };
        delete next[post.id];
        return next;
      });
      try {
        localStorage.removeItem(tokenKey(post.id));
      } catch {}
    }
    setDeleting(null);
  }

  function postErrorMessage(data: any, fallback: string): string {
    switch (data?.error) {
      case "rate_limited":
        return `Posting too fast. Try again in ${data.retry_after_minutes} min.`;
      case "busy":
        return "The wall is busy right now. Try again in a bit.";
      case "invalid_note":
        return "Note is empty or too long.";
      case "invalid_name":
        return "Name is too long.";
      case "image_too_large":
        return "Drawing is too large. Try a simpler one.";
      case "invalid_image":
        return "Drawing could not be read. Try again.";
      default:
        return fallback;
    }
  }

  async function submitNote(e: FormEvent) {
    e.preventDefault();
    const text = note.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const token = newToken();
      const tokenHash = await sha256Hex(token);
      const { data, error } = await sb.functions.invoke("create-wall-post", {
        body: { kind: "note", body: text, author: name.trim() || null, tokenHash, honeypot: hp },
      });
      if (error || !data?.ok || !data.post) {
        setSubmitError(postErrorMessage(data, "Could not post your note. Try again."));
      } else {
        const post = data.post as WallPost;
        addPost(post);
        rememberOwner(post.id, token);
        setNote("");
      }
    } catch {
      setSubmitError("Could not post your note. Try again.");
    }
    setSubmitting(false);
  }

  async function submitDrawing() {
    if (!hasDrawing || submitting) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("no blob");
      const imageBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(blob);
      });
      const token = newToken();
      const tokenHash = await sha256Hex(token);
      const { data, error } = await sb.functions.invoke("create-wall-post", {
        body: {
          kind: "drawing",
          imageBase64,
          author: name.trim() || null,
          tokenHash,
          honeypot: hp,
        },
      });
      if (error || !data?.ok || !data.post) {
        setSubmitError(postErrorMessage(data, "Could not post your drawing. Try again."));
      } else {
        const post = data.post as WallPost;
        addPost(post);
        rememberOwner(post.id, token);
        setTab("note");
      }
    } catch {
      setSubmitError("Could not post your drawing. Try again.");
    }
    setSubmitting(false);
  }

  return (
    <div className="font-sans">
      {/* Composer */}
      <div className="border border-[var(--rule)] p-4">
        <div className="flex items-center gap-5 text-[13px] font-medium mb-4">
          <button
            type="button"
            onClick={() => { setTab("note"); setSubmitError(null); }}
            className={tab === "note"
              ? "text-[var(--fg)] underline decoration-[var(--link)] decoration-2 underline-offset-[6px]"
              : "text-[var(--fg-faint)] hover:text-[var(--fg-soft)] transition-colors"}
          >
            write a note
          </button>
          <button
            type="button"
            onClick={() => { setTab("drawing"); setSubmitError(null); }}
            className={tab === "drawing"
              ? "text-[var(--fg)] underline decoration-[var(--link)] decoration-2 underline-offset-[6px]"
              : "text-[var(--fg-faint)] hover:text-[var(--fg-soft)] transition-colors"}
          >
            draw
          </button>
        </div>

        <input
          type="text"
          value={hp}
          onChange={(e) => setHp(e.target.value)}
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
        />

        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_NAME}
          placeholder="name (optional)"
          aria-label="Your name"
          className="w-full bg-transparent border border-[var(--rule)] px-3 py-2 mb-3 font-sans text-[13px] text-[var(--fg)] placeholder:text-[var(--fg-faint)] caret-[var(--link)] outline-none focus:border-[var(--fg-soft)]"
        />

        {tab === "note" ? (
          <form onSubmit={submitNote} className="space-y-3">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={MAX_NOTE}
              rows={3}
              placeholder="Leave a note…"
              className="w-full bg-transparent border border-[var(--rule)] p-3 font-serif text-[17px] leading-[1.55] text-[var(--fg)] placeholder:text-[var(--fg-faint)] caret-[var(--link)] outline-none focus:border-[var(--fg-soft)] resize-y"
            />
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-[var(--fg-faint)] tabular">{note.length}/{MAX_NOTE}</span>
              <button
                type="submit"
                disabled={submitting || !note.trim()}
                className="text-[12px] font-medium link disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {submitting ? "posting…" : "post note"}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className="w-full h-auto border border-[var(--rule)] touch-none cursor-pencil dark:invert"
            />
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={clearCanvas}
                className="text-[12px] font-medium text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors"
              >
                clear
              </button>
              <button
                type="button"
                onClick={submitDrawing}
                disabled={submitting || !hasDrawing}
                className="text-[12px] font-medium link disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {submitting ? "posting…" : "post drawing"}
              </button>
            </div>
          </div>
        )}

        {submitError && (
          <p className="text-[12px] font-medium text-[var(--link)] mt-3" role="alert">{submitError}</p>
        )}
      </div>

      {deleteError && (
        <p className="text-[12px] font-medium text-[var(--link)] mt-6" role="alert">{deleteError}</p>
      )}

      {/* Posts */}
      {loading ? (
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--fg-faint)] mt-6">Loading…</p>
      ) : loadError ? (
        <div className="text-[14px] text-[var(--fg-soft)] mt-6">
          <span>{loadError}</span>{" "}
          <button type="button" onClick={loadPosts} className="text-[14px] font-medium link">retry</button>
        </div>
      ) : posts.length === 0 ? (
        <p className="font-serif text-[17px] italic text-[var(--fg-soft)] mt-6">No posts yet. Be the first.</p>
      ) : (
        <ul className="grid sm:grid-cols-2 gap-4 mt-6">
          {posts.map((p) => (
            <li key={p.id} className="border border-[var(--rule)] p-4">
              {p.kind === "note" ? (
                <p className="font-serif text-[17px] leading-[1.55] text-[var(--fg)] whitespace-pre-wrap break-words">{p.body}</p>
              ) : (
                <img
                  src={imageUrl(p.drawing_path!)}
                  alt="A drawing from a visitor"
                  loading="lazy"
                  className="w-full h-auto border border-[var(--rule)] dark:invert"
                />
              )}
              <div className="flex items-center justify-between mt-3">
                <span className="flex items-baseline gap-2">
                  <span className="font-sans text-[12px] font-medium text-[var(--fg-soft)] break-words">
                    ~ {p.author ?? "anonymous"}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--fg-faint)] tabular">{timeAgo(p.created_at)}</span>
                </span>
                {owned[p.id] && (
                  <button
                    type="button"
                    onClick={() => setPendingDelete(p)}
                    disabled={deleting === p.id}
                    className="font-sans text-[11px] font-medium text-[var(--fg-faint)] hover:text-[var(--link)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {deleting === p.id ? "deleting…" : "delete"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
          onClick={() => setPendingDelete(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-post-title"
            className="w-full max-w-sm bg-[var(--bg)] border border-[var(--rule)] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-post-title" className="text-title text-[var(--fg)] mb-2">Delete this post?</h2>
            <p className="text-[14px] text-[var(--fg-soft)] leading-[1.5] mb-5">
              This removes it from the wall for everyone. It cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-5 font-sans text-[13px] font-medium">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors"
              >
                cancel
              </button>
              <button
                type="button"
                onClick={() => deletePost(pendingDelete)}
                className="link"
              >
                delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
