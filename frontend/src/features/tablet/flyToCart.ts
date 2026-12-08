/* Add-to-order motion: when the order's item count goes up, a small disc flies from where the
 * guest last touched into the order pill (whichever of the given targets is on screen), and the
 * pill gives a soft bump. Works for quick "+" and for the dish sheet alike. Skipped when the
 * guest's device asks for reduced motion. */

import { createRef, useEffect, useRef, useState, type RefObject } from "react";

let lastTouch: { x: number; y: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => (lastTouch = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
}

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function visible(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

export function useFlyToCart(count: number) {
  const targets = useRef<RefObject<HTMLAnchorElement | HTMLButtonElement>[]>([createRef(), createRef()]).current;
  const [bump, setBump] = useState(0);
  const prev = useRef(count);

  useEffect(() => {
    const grew = count > prev.current;
    prev.current = count;
    if (!grew) return;
    const timer = window.setTimeout(() => setBump((n) => n + 1), reducedMotion() ? 0 : 560);
    const to = targets.map((r) => r.current).find(visible);
    const from = lastTouch;
    if (!to || !from || reducedMotion() || typeof document.body.animate !== "function") return () => window.clearTimeout(timer);

    const b = to.getBoundingClientRect();
    const size = 22;
    const dot = document.createElement("div");
    dot.setAttribute("aria-hidden", "true");
    Object.assign(dot.style, {
      position: "fixed",
      left: `${from.x - size / 2}px`,
      top: `${from.y - size / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: "999px",
      background: "var(--g-accent, #3F4A3A)",
      boxShadow: "0 8px 24px rgba(38,41,31,.35)",
      zIndex: "60",
      pointerEvents: "none",
    });
    document.body.appendChild(dot);
    const dx = b.left + b.width / 2 - from.x;
    const dy = b.top + b.height / 2 - from.y;
    const anim = dot.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 90}px) scale(.8)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${dx}px, ${dy}px) scale(.35)`, opacity: 0.25 },
      ],
      { duration: 620, easing: "cubic-bezier(.45,0,.55,1)" },
    );
    const done = () => dot.remove();
    anim.onfinish = done;
    anim.oncancel = done;
    return () => window.clearTimeout(timer);
  }, [count, targets]);

  return { targets, bump };
}
