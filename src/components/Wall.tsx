import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { createClient } from "@supabase/supabase-js";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";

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

type WallSettingsRow = {
  posting_paused: boolean;
  paused_message: string | null;
};

const MAX_NOTE = 500;
const MAX_NAME = 40;
const DEFAULT_PAUSED_MESSAGE =
  "New notes and drawings are off for now. Existing posts are still here to read. Check back later.";
const CANVAS_W = 640;
const CANVAS_H = 400;
// Drawings are saved as black ink on a transparent background,
// and flipped to white in dark mode with CSS.
const INK = "#000000";
const tokenKey = (id: string) => `wall-owner:${id}`;
const TABS = [
  { id: "note", label: "write a note" },
  { id: "drawing", label: "draw" },
] as const;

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

function wallLook(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  const n = Math.abs(h);
  const rotations = [-2.4, -1.1, 1.4, 2.1];
  return { rotate: rotations[n % rotations.length], paper: n % 4 };
}

const demoSvg = (inner: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><g fill="none" stroke="#000" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`
  )}`;

const DEMO_DRAWINGS: Record<string, string> = {
  "demo:heart": demoSvg(
    `<path d="M320 330 C 215 258, 145 195, 175 122 C 205 58, 290 68, 320 142 C 350 68, 435 58, 465 122 C 495 195, 425 258, 320 330 Z"/><path d="M250 150 C 235 170, 240 195, 255 210"/>`
  ),
  "demo:smiley": demoSvg(
    `<circle cx="320" cy="200" r="110"/><circle cx="285" cy="170" r="9" fill="#000"/><circle cx="355" cy="170" r="9" fill="#000"/><path d="M265 235 C 295 280, 345 280, 375 235"/>`
  ),
  "demo:house": demoSvg(
    `<path d="M200 320 L 200 200 L 320 110 L 440 200 L 440 320 Z"/><path d="M285 320 L 285 255 L 355 255 L 355 320"/><path d="M170 212 L 320 95 L 470 212"/>`
  ),
  "demo:stars": demoSvg(
    `<path d="M230 130 L 255 200 L 330 200 L 270 245 L 290 315 L 230 275 L 170 315 L 190 245 L 130 200 L 205 200 Z"/><path d="M430 150 L 445 190 L 490 190 L 455 215 L 465 255 L 430 230 L 395 255 L 405 215 L 370 190 L 415 190 Z"/><circle cx="520" cy="130" r="5" fill="#000"/><circle cx="120" cy="300" r="5" fill="#000"/>`
  ),
};

const DEMO_POSTS: WallPost[] = [
  { id: "demo-1", kind: "note", body: "First time on this wall. It looks great!", author: "Deniz", drawing_path: null, created_at: "" },
  { id: "demo-2", kind: "drawing", body: null, author: "Mert", drawing_path: "demo:heart", created_at: "" },
  { id: "demo-3", kind: "note", body: "Hi from Ankara. Good luck with the exam!", author: null, drawing_path: null, created_at: "" },
  { id: "demo-4", kind: "note", body: "Clipo is very fast. Nice work.", author: "suna", drawing_path: null, created_at: "" },
  { id: "demo-5", kind: "drawing", body: null, author: null, drawing_path: "demo:smiley", created_at: "" },
  { id: "demo-6", kind: "note", body: "The wall is a fun idea. Please keep it open.", author: "Kaan", drawing_path: null, created_at: "" },
  { id: "demo-7", kind: "drawing", body: null, author: "elif", drawing_path: "demo:house", created_at: "" },
  { id: "demo-8", kind: "note", body: "Came here from GitHub. I like the simple design and the dark theme a lot.", author: "Ali", drawing_path: null, created_at: "" },
  { id: "demo-9", kind: "drawing", body: null, author: null, drawing_path: "demo:stars", created_at: "" },
  { id: "demo-10", kind: "note", body: "hello world", author: null, drawing_path: null, created_at: "" },
];
const DEMO_AGES = [2, 18, 55, 130, 300, 700, 1500, 2600, 4300, 8200];

export default function Wall({ supabaseUrl, supabaseAnonKey }: Props) {
  const sb = useMemo(() => createClient(supabaseUrl, supabaseAnonKey), [supabaseUrl, supabaseAnonKey]);
  const reduce = useReducedMotion();

  const [posts, setPosts] = useState<WallPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ownerKey, setOwnerKey] = useState<string | null>(null);
  const [postingPaused, setPostingPaused] = useState<boolean | null>(null);
  const [pausedMessage, setPausedMessage] = useState(DEFAULT_PAUSED_MESSAGE);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [messageModal, setMessageModal] = useState<"disable" | "edit" | null>(null);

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
  const [banning, setBanning] = useState<string | null>(null);
  const [banError, setBanError] = useState<string | null>(null);
  const [pendingBan, setPendingBan] = useState<WallPost | null>(null);

  const dialogOpener = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPoint = useRef<{ x: number; y: number } | null>(null);
  const [hasDrawing, setHasDrawing] = useState(false);

  const imageUrl = (path: string) =>
    DEMO_DRAWINGS[path] ?? `${supabaseUrl}/storage/v1/object/public/wall-drawings/${path}`;

  function applyWallSettings(row: Partial<WallSettingsRow> | null | undefined) {
    if (!row) return;
    setPostingPaused(Boolean(row.posting_paused));
    setPausedMessage(row.paused_message?.trim() || DEFAULT_PAUSED_MESSAGE);
  }

  async function loadWallSettings() {
    const { data, error } = await sb
      .from("wall_settings")
      .select("posting_paused, paused_message")
      .eq("id", true)
      .maybeSingle();
    if (error) setPostingPaused(false);
    else applyWallSettings(data as WallSettingsRow | null);
  }

  async function loadPosts() {
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("wallDemo")) {
      const now = Date.now();
      setPosts(
        DEMO_POSTS.map((p, i) => ({
          ...p,
          created_at: new Date(now - DEMO_AGES[i] * 60 * 1000).toISOString(),
        }))
      );
      setLoading(false);
      return;
    }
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
    let key: string | null = null;
    const fromHash = window.location.hash.match(/(?:^#|&)owner=([^&]+)/);
    if (fromHash?.[1]) {
      key = decodeURIComponent(fromHash[1]);
      try {
        localStorage.setItem("wall-owner-key", key);
      } catch {}
      history.replaceState(null, "", window.location.pathname + window.location.search);
    } else {
      try {
        key = localStorage.getItem("wall-owner-key");
      } catch {}
    }
    if (key) setOwnerKey(key);
    loadWallSettings();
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
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "wall_settings" },
        (payload) => {
          applyWallSettings(payload.new as Partial<WallSettingsRow>);
        }
      )
      .subscribe();
    return () => {
      sb.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb]);

  useEffect(() => {
    if (!pendingDelete && !pendingBan && !messageModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPendingDelete(null);
        setPendingBan(null);
        setMessageModal(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Put focus back on the button that opened the dialog (if it still exists).
      const opener = dialogOpener.current;
      dialogOpener.current = null;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [pendingDelete, pendingBan, messageModal]);

  function clearCanvas(feedback = false) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    setHasDrawing(false);
    if (feedback && !reduce && typeof canvas.animate === "function") {
      canvas.animate([{ opacity: 0.3 }, { opacity: 1 }], {
        duration: 280,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      });
    }
  }

  useEffect(() => {
    if (tab === "drawing") clearCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if ((!token && !ownerKey) || deleting) return;
    setPendingDelete(null);
    setDeleting(post.id);
    setDeleteError(null);
    const credentials: Record<string, string> = { id: post.id };
    if (token) credentials.token = token;
    if (ownerKey) credentials.ownerKey = ownerKey;
    const { data, error } = await sb.functions.invoke("delete-wall-post", {
      body: credentials,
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

  async function banPost(post: WallPost) {
    if (!ownerKey || banning) return;
    setPendingBan(null);
    setBanning(post.id);
    setBanError(null);
    const { data, error } = await sb.functions.invoke("ban-wall-post", {
      body: { id: post.id, ownerKey },
    });
    if (error || data?.ok !== true) {
      setBanError("Could not ban this owner. Try again.");
    } else {
      const ids: string[] = Array.isArray(data.deletedIds) ? data.deletedIds : [post.id];
      const removed = new Set(ids);
      setPosts((prev) => prev.filter((p) => !removed.has(p.id)));
      for (const id of ids) {
        try {
          localStorage.removeItem(tokenKey(id));
        } catch {}
      }
    }
    setBanning(null);
  }

  async function saveWallSettings(nextPaused: boolean): Promise<boolean> {
    if (!ownerKey || ownerBusy) return false;
    setOwnerBusy(true);
    setOwnerError(null);
    const { data, error } = await sb.functions.invoke("set-wall-settings", {
      body: {
        ownerKey,
        postingPaused: nextPaused,
        message: pausedMessage.trim(),
      },
    });
    const ok = !error && data?.ok === true;
    if (!ok) {
      setOwnerError(data?.error === "message_too_long" ? "Message is too long." : "Could not update posting.");
    } else {
      applyWallSettings({
        posting_paused: data.settings.postingPaused,
        paused_message: data.settings.pausedMessage,
      });
    }
    setOwnerBusy(false);
    return ok;
  }

  function postErrorMessage(data: any, fallback: string): string {
    switch (data?.error) {
      case "rate_limited":
        return `Posting too fast. Try again in ${data.retry_after_minutes} min.`;
      case "busy":
        return "The wall is busy right now. Try again in a bit.";
      case "paused":
        return "Posting is paused for now. Check back later.";
      case "banned":
        return "Posting is not available for you.";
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
    <MotionConfig reducedMotion="user">
      <div className="font-sans">
        {ownerKey && postingPaused !== null && (
          <div className="border border-[var(--rule)] p-3 mb-4">
            <div className="flex items-center justify-end gap-4 font-sans text-[12px] font-medium">
              {postingPaused ? (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      dialogOpener.current = e.currentTarget;
                      setOwnerError(null);
                      setMessageModal("edit");
                    }}
                    disabled={ownerBusy}
                    className="btn-press text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    update message
                  </button>
                  <button
                    type="button"
                    onClick={() => saveWallSettings(false)}
                    disabled={ownerBusy}
                    className="link btn-press disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {ownerBusy ? "saving" : "enable posting"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    dialogOpener.current = e.currentTarget;
                    setOwnerError(null);
                    setMessageModal("disable");
                  }}
                  disabled={ownerBusy}
                  className="link btn-press disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {ownerBusy ? "saving" : "disable posting"}
                </button>
              )}
            </div>
            {ownerError && (
              <p className="text-[12px] font-medium text-[var(--link)] mt-2.5" role="alert">{ownerError}</p>
            )}
          </div>
        )}

        {/* Composer */}
        {postingPaused === null ? null : postingPaused ? (
          <div className="border border-[var(--rule)] p-4" role="status">
            <p className="text-[13px] font-medium text-[var(--fg)]">Posting is paused for now</p>
            <p className="mt-1.5 text-[14px] leading-[1.55] text-[var(--fg-soft)]">
              {pausedMessage}
            </p>
          </div>
        ) : (
        <div className="border border-[var(--rule)] p-4 transition-colors duration-300 focus-within:border-[var(--fg-faint)]">
          <div className="flex items-center gap-5 text-[13px] font-medium mb-4">
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setTab(t.id); setSubmitError(null); }}
                  className={`relative pb-2 -mb-2 transition-colors duration-300 ${
                    active
                      ? "text-[var(--fg)]"
                      : "text-[var(--fg-faint)] hover:text-[var(--fg-soft)]"
                  }`}
                >
                  {t.label}
                  {active && (
                    <motion.span
                      layoutId="wall-tab-indicator"
                      className="absolute left-0 right-0 bottom-0 h-[2px] bg-[var(--link)]"
                      transition={{ type: "spring", stiffness: 480, damping: 36 }}
                    />
                  )}
                </button>
              );
            })}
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
            className="w-full bg-transparent border border-[var(--rule)] px-3 py-2 mb-3 font-sans text-[13px] text-[var(--fg)] placeholder:text-[var(--fg-faint)] caret-[var(--link)] outline-none transition-colors duration-200 focus:border-[var(--fg-soft)]"
          />

          <div key={tab} className="panel-in">
            {tab === "note" ? (
              <form onSubmit={submitNote} className="space-y-3">
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={MAX_NOTE}
                  rows={3}
                  placeholder="Leave a note…"
                  className="w-full bg-transparent border border-[var(--rule)] p-3 font-serif text-[17px] leading-[1.55] text-[var(--fg)] placeholder:text-[var(--fg-faint)] caret-[var(--link)] outline-none transition-colors duration-200 focus:border-[var(--fg-soft)] resize-y"
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-[var(--fg-faint)] tabular">{note.length}/{MAX_NOTE}</span>
                  <button
                    type="submit"
                    disabled={submitting || !note.trim()}
                    className="link btn-press text-[12px] font-medium disabled:opacity-40 disabled:cursor-not-allowed"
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
                    onClick={() => clearCanvas(true)}
                    disabled={!hasDrawing}
                    className="btn-press text-[12px] font-medium text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    clear
                  </button>
                  <button
                    type="button"
                    onClick={submitDrawing}
                    disabled={submitting || !hasDrawing}
                    className="link btn-press text-[12px] font-medium disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {submitting ? "posting…" : "post drawing"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {submitError && (
            <p className="text-[12px] font-medium text-[var(--link)] mt-3 panel-in" role="alert">{submitError}</p>
          )}
        </div>
        )}

        {(deleteError || banError) && (
          <p className="text-[12px] font-medium text-[var(--link)] mt-6 panel-in" role="alert">{deleteError || banError}</p>
        )}

        {/* Posts */}
        {loading ? (
          <div role="status" className="mt-6">
            <span className="sr-only">Loading wall posts…</span>
            <div aria-hidden="true" className="grid sm:grid-cols-2 gap-4">
              {[0, 1].map((i) => (
                <div key={i} className="border border-[var(--rule)] p-4 motion-safe:animate-pulse">
                  <div className="h-3 w-4/5 bg-[var(--rule)]" />
                  <div className="h-3 w-3/5 bg-[var(--rule)] mt-2.5" />
                  <div className="h-2.5 w-1/3 bg-[var(--rule)] mt-5 opacity-70" />
                </div>
              ))}
            </div>
          </div>
        ) : loadError ? (
          <div className="text-[14px] text-[var(--fg-soft)] mt-6 panel-in">
            <span>{loadError}</span>{" "}
            <button type="button" onClick={loadPosts} className="text-[14px] font-medium link btn-press">retry</button>
          </div>
        ) : posts.length === 0 ? (
          <p className="font-serif text-[17px] italic text-[var(--fg-soft)] mt-6 panel-in">
            {postingPaused ? "No posts right now." : "No posts yet. Be the first."}
          </p>
        ) : (
          <div className="wall-surface mt-6">
          <ul className="grid sm:grid-cols-2 gap-6 pt-2 items-start">
            <AnimatePresence>
              {posts.map((p, i) => {
                const look = wallLook(p.id);
                return (
                <motion.li
                  key={p.id}
                  layout="position"
                  style={{ rotate: reduce ? 0 : look.rotate }}
                  initial={{ opacity: 0, y: 18, scale: 0.98 }}
                  whileInView={{
                    opacity: 1,
                    y: 0,
                    scale: 1,
                    transition: {
                      type: "spring",
                      stiffness: 240,
                      damping: 26,
                      delay: reduce ? 0 : Math.min(i, 6) * 0.055,
                    },
                  }}
                  viewport={{ once: true, amount: 0.12 }}
                  exit={{ opacity: 0, scale: 0.95, y: -6, transition: { duration: 0.18, ease: "easeIn" } }}
                  whileHover={reduce ? undefined : { rotate: 0, y: -3, scale: 1.02 }}
                  transition={{ layout: { type: "spring", stiffness: 340, damping: 34 } }}
                  className={`wall-card relative w-full p-4 pt-5 border ${
                    p.kind === "drawing" ? "wall-drawing-card" : `wall-paper-${look.paper}`
                  }`}
                >
                  <span className="tape" aria-hidden="true" />
                  {p.kind === "note" ? (
                    <p className="font-serif text-[17px] leading-[1.55] text-[var(--fg)] whitespace-pre-wrap break-words">{p.body}</p>
                  ) : (
                    <img
                      src={imageUrl(p.drawing_path!)}
                      alt="A drawing from a visitor"
                      loading="lazy"
                      className="w-full h-auto max-h-[220px] object-contain dark:invert"
                    />
                  )}
                  <div className="flex items-center justify-between mt-3">
                    <span className="flex items-baseline gap-2">
                      <span className="font-sans text-[12px] font-medium text-[var(--fg-soft)] break-words">
                        ~ {p.author ?? "anonymous"}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--fg-faint)] tabular">{timeAgo(p.created_at)}</span>
                    </span>
                    <span className="flex items-baseline gap-3 shrink-0">
                      {ownerKey && (
                        <button
                          type="button"
                          onClick={(e) => {
                            dialogOpener.current = e.currentTarget;
                            setPendingBan(p);
                          }}
                          disabled={banning === p.id || deleting === p.id}
                          aria-label={`Ban owner of post by ${p.author ?? "anonymous"}`}
                          className="btn-press font-sans text-[11px] font-medium text-[var(--fg-faint)] hover:text-[var(--link)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {banning === p.id ? "banning" : "ban"}
                        </button>
                      )}
                    {(owned[p.id] || ownerKey) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          dialogOpener.current = e.currentTarget;
                          setPendingDelete(p);
                        }}
                        disabled={deleting === p.id || banning === p.id}
                        aria-label={`Delete post by ${p.author ?? "anonymous"}`}
                        className="btn-press font-sans text-[11px] font-medium text-[var(--fg-faint)] hover:text-[var(--link)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {deleting === p.id ? "deleting…" : "delete"}
                      </button>
                    )}
                    </span>
                  </div>
                </motion.li>
              );
              })}
            </AnimatePresence>
          </ul>
          </div>
        )}

        <AnimatePresence>
          {pendingDelete && (
            <motion.div
              key="delete-backdrop"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-6 backdrop-blur-[2px]"
              onClick={() => setPendingDelete(null)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.16, ease: "easeIn" } }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-post-title"
                className="w-full max-w-sm bg-[var(--bg)] border border-[var(--rule)] p-5 shadow-[0_30px_70px_-24px_rgba(0,0,0,0.55)]"
                onClick={(e) => e.stopPropagation()}
                initial={{ opacity: 0, y: 16, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.97, transition: { duration: 0.14, ease: "easeIn" } }}
                transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.8 }}
              >
                <h2 id="delete-post-title" className="text-title text-[var(--fg)] mb-2">Delete this post?</h2>
                <p className="text-[14px] text-[var(--fg-soft)] leading-[1.5] mb-5">
                  This removes it from the wall for everyone. It cannot be undone.
                </p>
                <div className="flex items-center justify-end gap-5 font-sans text-[13px] font-medium">
                  <button
                    autoFocus
                    type="button"
                    onClick={() => setPendingDelete(null)}
                    className="btn-press text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors"
                  >
                    cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => deletePost(pendingDelete)}
                    className="link btn-press"
                  >
                    delete
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {pendingBan && (
            <motion.div
              key="ban-backdrop"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-6 backdrop-blur-[2px]"
              onClick={() => setPendingBan(null)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.16, ease: "easeIn" } }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="ban-post-title"
                className="w-full max-w-sm bg-[var(--bg)] border border-[var(--rule)] p-5 shadow-[0_30px_70px_-24px_rgba(0,0,0,0.55)]"
                onClick={(e) => e.stopPropagation()}
                initial={{ opacity: 0, y: 16, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.97, transition: { duration: 0.14, ease: "easeIn" } }}
                transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.8 }}
              >
                <h2 id="ban-post-title" className="text-title text-[var(--fg)] mb-2">Ban this owner?</h2>
                <p className="text-[14px] text-[var(--fg-soft)] leading-[1.5] mb-5">
                  This deletes this post and every post from the same owner, and blocks them from posting again.
                </p>
                <div className="flex items-center justify-end gap-5 font-sans text-[13px] font-medium">
                  <button
                    autoFocus
                    type="button"
                    onClick={() => setPendingBan(null)}
                    className="btn-press text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors"
                  >
                    cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingBan) banPost(pendingBan);
                    }}
                    className="link btn-press"
                  >
                    ban
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {messageModal && (
            <motion.div
              key="pause-message-backdrop"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-6 backdrop-blur-[2px]"
              onClick={() => setMessageModal(null)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.16, ease: "easeIn" } }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="pause-message-title"
                className="w-full max-w-sm bg-[var(--bg)] border border-[var(--rule)] p-5 shadow-[0_30px_70px_-24px_rgba(0,0,0,0.55)]"
                onClick={(e) => e.stopPropagation()}
                initial={{ opacity: 0, y: 16, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.97, transition: { duration: 0.14, ease: "easeIn" } }}
                transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.8 }}
              >
                <h2 id="pause-message-title" className="text-title text-[var(--fg)] mb-3">
                  {messageModal === "disable" ? "Disable posting" : "Edit paused message"}
                </h2>
                <label
                  htmlFor="wall-pause-message"
                  className="block mb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--fg-faint)]"
                >
                  Message shown to visitors
                </label>
                <input
                  id="wall-pause-message"
                  type="text"
                  autoFocus
                  value={pausedMessage}
                  onChange={(e) => setPausedMessage(e.target.value)}
                  maxLength={300}
                  placeholder={DEFAULT_PAUSED_MESSAGE}
                  className="w-full bg-transparent border border-[var(--rule)] px-3 py-2 font-sans text-[13px] text-[var(--fg)] placeholder:text-[var(--fg-faint)] caret-[var(--link)] outline-none transition-colors duration-200 focus:border-[var(--fg-soft)]"
                />
                {ownerError && (
                  <p className="text-[12px] font-medium text-[var(--link)] mt-2.5" role="alert">{ownerError}</p>
                )}
                <div className="flex items-center justify-end gap-5 font-sans text-[13px] font-medium mt-5">
                  <button
                    type="button"
                    onClick={() => setMessageModal(null)}
                    className="btn-press text-[var(--fg-faint)] hover:text-[var(--fg)] transition-colors"
                  >
                    cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (await saveWallSettings(true)) setMessageModal(null);
                    }}
                    disabled={ownerBusy}
                    className="link btn-press disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {ownerBusy ? "saving" : messageModal === "disable" ? "disable posting" : "save message"}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
