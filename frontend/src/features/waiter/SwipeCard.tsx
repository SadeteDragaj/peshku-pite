/* A card that acts on a swipe: right = "E mora" (take it), left = "Kryer" (done). The colour
 * behind the card says what letting go will do. Buttons stay for keyboards and screen readers. */

import { useRef, useState, type ReactNode } from "react";

const THRESHOLD = 96;

export function SwipeCard({
  children,
  onRight,
  onLeft,
  rightLabel = "E mora",
  leftLabel = "Kryer",
  label,
}: {
  children: ReactNode;
  /** null = this card can't be taken (someone already has it) */
  onRight: (() => void) | null;
  onLeft: () => void;
  rightLabel?: string;
  leftLabel?: string;
  label: string;
}) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  const start = useRef<{ x: number; y: number; id: number; locked: "x" | "y" | null } | null>(null);
  // A swipe is not a tap: swallow the click that follows a horizontal drag
  const dragged = useRef(false);

  const finish = (dir: 1 | -1) => {
    setLeaving(dir);
    window.setTimeout(() => {
      (dir === 1 ? onRight : onLeft)?.();
      setLeaving(0);
      setDx(0);
    }, 220);
  };

  const shown = leaving ? leaving * 480 : dx;
  const right = shown > 0;
  const armed = Math.abs(dx) >= THRESHOLD;

  return (
    <li className="relative list-none overflow-hidden rounded-[18px]" data-testid="swipe-card">
      {/* What letting go does */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 flex items-center px-5 text-sm font-semibold transition-colors ${
          right ? `justify-start ${armed || leaving ? "bg-tablio-olive text-tablio-olive-ink" : "bg-tablio-olive/60 text-tablio-olive-ink"}` : `justify-end ${armed || leaving ? "bg-status-ready text-tablio-on" : "bg-status-ready/60 text-tablio-on"}`
        } ${shown === 0 ? "opacity-0" : "opacity-100"}`}
      >
        {right ? `✓ ${rightLabel}` : `${leftLabel} ✓`}
      </div>
      <div
        role="group"
        aria-label={label}
        className={`relative bg-tablio-card ${start.current ? "" : "transition-transform duration-300 ease-silk"}`}
        style={{ transform: `translateX(${shown}px)`, touchAction: "pan-y" }}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, locked: null };
          dragged.current = false;
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s || s.id !== e.pointerId) return;
          const x = e.clientX - s.x;
          const y = e.clientY - s.y;
          if (!s.locked && (Math.abs(x) > 8 || Math.abs(y) > 8)) {
            s.locked = Math.abs(x) > Math.abs(y) ? "x" : "y";
            dragged.current = s.locked === "x";
            if (s.locked === "x") (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          }
          if (s.locked !== "x") return;
          // No pull to the right when there's nothing to take
          setDx(onRight ? x : Math.min(0, x));
        }}
        onPointerUp={() => {
          const was = dx;
          start.current = null;
          if (was >= THRESHOLD && onRight) finish(1);
          else if (was <= -THRESHOLD) finish(-1);
          else setDx(0);
        }}
        onClickCapture={(e) => {
          if (dragged.current) {
            e.preventDefault();
            e.stopPropagation();
            dragged.current = false;
          }
        }}
        onPointerCancel={() => {
          start.current = null;
          setDx(0);
        }}
      >
        {children}
      </div>
    </li>
  );
}
