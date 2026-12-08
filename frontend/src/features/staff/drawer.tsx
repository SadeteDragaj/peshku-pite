/* Shared staff building blocks for S5: a side drawer, and drag-and-drop reordering of a list
 * (mouse / touch via HTML drag events, keyboard via the handle's arrow keys). */

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";

/** Panel sliding in from the right; Escape or the backdrop closes it. */
export function Drawer({ label, onClose, children, width = "max-w-[560px]" }: { label: string; onClose: () => void; children: ReactNode; width?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Once per opening: a parent re-rendering must not pull focus out of the field being typed in
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 animate-pip-fade bg-black/30" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`relative flex h-full w-full ${width} animate-slide-in flex-col overflow-y-auto border-l border-tablio-line bg-tablio-card shadow-[0_0_40px_rgb(var(--t-shadow)/.18)] outline-none`}
      >
        <button onClick={onClose} aria-label="Mbyll" className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full text-xl text-tablio-muted hover:bg-tablio-chip">
          ×
        </button>
        {children}
      </div>
    </div>
  );
}

/** A copy of *list* with the entry at *from* moved to *to*. */
export function reorder<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
  const [moved] = out.splice(from, 1);
  out.splice(to, 0, moved);
  return out;
}

/** Drag-and-drop for one list. `item(i)` goes on each row, `handle(i, name)` on its grip button. */
export function useDragList(count: number, onMove: (from: number, to: number) => void) {
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const end = () => {
    setFrom(null);
    setOver(null);
  };
  return {
    dragging: from,
    over,
    item: (i: number) => ({
      draggable: true,
      "data-dragging": from === i ? "true" : undefined,
      "data-over": over === i && from !== null && from !== i ? "true" : undefined,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer?.setData("text/plain", String(i));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        setFrom(i);
      },
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        if (over !== i) setOver(i);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const start = from ?? Number(e.dataTransfer?.getData("text/plain"));
        if (Number.isInteger(start) && start !== i) onMove(start, i);
        end();
      },
      onDragEnd: end,
    }),
    handle: (i: number, name: string) => ({
      type: "button" as const,
      "aria-label": `Zhvendos ${name} (shigjetat lart/poshtë)`,
      title: "Tërhiqe, ose përdor shigjetat",
      onKeyDown: (e: KeyboardEvent) => {
        const step = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : 0;
        if (!step) return;
        e.preventDefault();
        const to = i + step;
        if (to >= 0 && to < count) onMove(i, to);
      },
    }),
  };
}

export const GRIP = "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01";
