import { useEffect, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";

type Theme = "light" | "dark";

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void> };
};

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.2 14.6A8.4 8.4 0 1 1 9.4 3.8a6.8 6.8 0 0 0 10.8 10.8Z" />
    </svg>
  );
}

// Icon and label are styled from the .dark class on <html> (see global.css),
// so they never flash the wrong state on load. React only handles the click.
export default function Controls() {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    const t = (document.documentElement.dataset.theme as Theme) || "light";
    setTheme(t);
  }, []);

  function applyTheme(next: Theme) {
    const root = document.documentElement;
    root.classList.toggle("dark", next === "dark");
    root.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {}
    flushSync(() => setTheme(next));
  }

  function toggleTheme(e: MouseEvent<HTMLButtonElement>) {
    const next: Theme = theme === "dark" ? "light" : "dark";
    const doc = document as ViewTransitionDocument;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduce || typeof doc.startViewTransition !== "function") {
      applyTheme(next);
      return;
    }

    // Circular reveal from the click point (from the button center for keyboard).
    const rect = e.currentTarget.getBoundingClientRect();
    const keyboard = e.detail === 0;
    const x = keyboard ? rect.left + rect.width / 2 : e.clientX;
    const y = keyboard ? rect.top + rect.height / 2 : e.clientY;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = doc.startViewTransition(() => applyTheme(next));
    transition.ready
      .then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          {
            duration: 650,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          }
        );
      })
      .catch(() => {});
  }

  const next = theme === "dark" ? "light" : "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className="theme-toggle"
    >
      <span className="theme-icon" aria-hidden="true">
        <span className="t-sun"><SunIcon /></span>
        <span className="t-moon"><MoonIcon /></span>
      </span>
      <span className="theme-label" aria-hidden="true">
        <span className="t-dark">dark</span>
        <span className="t-light">light</span>
      </span>
    </button>
  );
}
