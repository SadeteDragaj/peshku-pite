/* What happened just now, for the staff top bar: the live link's state, a short list of events
 * (new orders, guests calling, bills asked for) with an unread badge, and a toast for each one.
 * One socket per shell; the screens keep their own for reloading (useLiveReload). */

import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { ConnState } from "../../lib/realtime";
import { connectOrderSocket } from "./StaffShell";

export type FeedKind = "order" | "waiter" | "water" | "bill" | "ready";

export interface FeedItem {
  id: string;
  kind: FeedKind;
  title: string;
  table: number | null;
  at: number;
}

const REQUEST_TEXT: Record<string, { kind: FeedKind; text: string }> = {
  waiter: { kind: "waiter", text: "thërret kamarierin" },
  water: { kind: "water", text: "kërkon ujë" },
  bill: { kind: "bill", text: "kërkon llogarinë" },
};

/** A live event worth telling a person about, or null. */
export function describeEvent(evt: any, now = Date.now()): FeedItem | null {
  if (!evt || typeof evt !== "object") return null;
  if (evt.event === "order_created") {
    const n = evt.table_number ?? evt.order?.table_number ?? null;
    return { id: `o-${evt.order_id ?? now}`, kind: "order", title: n ? `Porosi e re · Tavolina ${n}` : "Porosi e re", table: n, at: now };
  }
  if (evt.event === "service_request" && evt.request) {
    const r = evt.request;
    const t = REQUEST_TEXT[r.kind] ?? { kind: "waiter" as FeedKind, text: "ka nevojë për ju" };
    const n = r.table_number ?? null;
    return { id: `r-${r.id ?? now}`, kind: t.kind, title: n ? `Tavolina ${n} ${t.text}` : `Një tavolinë ${t.text}`, table: n, at: now };
  }
  if (evt.event === "order_status_changed" && evt.status === "ready") {
    const n = evt.table_number ?? null;
    return { id: `y-${evt.order_id ?? now}`, kind: "ready", title: n ? `Gati për Tavolinën ${n}` : "Një porosi është gati", table: n, at: now };
  }
  return null;
}

const MAX = 30;

interface FeedState {
  items: FeedItem[];
  unread: number;
  toasts: FeedItem[];
  push: (item: FeedItem) => void;
  markRead: () => void;
  dismiss: (id: string) => void;
  clear: () => void;
}

export const useStaffFeed = create<FeedState>((set, get) => ({
  items: [],
  unread: 0,
  toasts: [],
  push: (item) => {
    if (get().items.some((i) => i.id === item.id)) return; // a replayed event is not news twice
    set((s) => ({ items: [item, ...s.items].slice(0, MAX), unread: s.unread + 1, toasts: [item, ...s.toasts].slice(0, 3) }));
    window.setTimeout(() => get().dismiss(item.id), 5000);
  },
  markRead: () => set({ unread: 0 }),
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  clear: () => set({ items: [], unread: 0, toasts: [] }),
}));

/** Opens the shell's socket; returns the link state for the top bar's dot. */
export function useStaffFeedSocket(enabled = true): ConnState {
  const [conn, setConn] = useState<ConnState>("connecting");
  useEffect(() => {
    if (!enabled) return;
    return connectOrderSocket((evt) => {
      const item = describeEvent(evt);
      if (item) useStaffFeed.getState().push(item);
    }, setConn);
  }, [enabled]);
  return conn;
}

export const FEED_DOT: Record<FeedKind, string> = {
  order: "bg-status-new",
  ready: "bg-status-ready",
  waiter: "bg-status-alert",
  water: "bg-status-new",
  bill: "bg-status-bill",
};

export const ago = (at: number, now = Date.now()) => {
  const m = Math.floor((now - at) / 60000);
  return m < 1 ? "tani" : m < 60 ? `${m} min më parë` : `${Math.floor(m / 60)} orë më parë`;
};

/** New events slide in at the top right and leave by themselves. */
export function EventToasts() {
  const { toasts, dismiss } = useStaffFeed();
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed right-4 top-4 z-[70] flex w-[min(360px,calc(100vw-32px))] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className="pointer-events-auto flex animate-enter items-center gap-3 rounded-2xl border border-tablio-line/70 bg-tablio-card/95 px-4 py-3 text-left shadow-lift backdrop-blur"
        >
          <span className={`h-2.5 w-2.5 flex-none rounded-full ${FEED_DOT[t.kind]}`} />
          <span className="min-w-0 flex-1 text-[15px] font-semibold">{t.title}</span>
          <span className="text-xs text-tablio-faint">tani</span>
        </button>
      ))}
    </div>
  );
}

/** A number that rolls to its new value instead of jumping (still under reduced motion). */
export function CountUp({ value, format = (n) => String(Math.round(n)), ms = 650 }: { value: number; format?: (n: number) => string; ms?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || typeof requestAnimationFrame === "undefined") {
      from.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = start + (value - start) * eased;
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <span className="tabular-nums">{format(shown)}</span>;
}
