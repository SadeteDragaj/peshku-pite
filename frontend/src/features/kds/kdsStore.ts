/* Zustand store for KDS order state + WebSocket lifecycle. */

import { create } from "zustand";
import { api } from "../../lib/api";
import { toMs } from "../../lib/time";
import { connectRealtime, type ConnState } from "../../lib/realtime";
import { staffSocketUrl } from "../../lib/ws";
import type { Order, OrderStatus, OrderWsEvent } from "./types";

const ACTIVE: OrderStatus[] = ["pending", "preparing", "ready"];

interface KdsState {
  orders: Record<string, Order>;
  connected: boolean;
  conn: ConnState;
  /** The first load finished (tickets present then don't chime) */
  loaded: boolean;

  /* Derived helpers */
  byStatus: (status: OrderStatus) => Order[];

  /* Actions */
  setConnected: (v: boolean) => void;
  setConn: (conn: ConnState) => void;
  upsertOrder: (order: Order) => void;
  loadOrders: () => Promise<void>;
  updateStatus: (orderId: string, status: OrderStatus) => Promise<void>;
  /** Tick an item off (optimistic; rolled back if the server refuses) */
  toggleItem: (orderId: string, itemId: string, done: boolean) => Promise<void>;
  /** One step back: long-press on a ticket, or recall of a completed one */
  undo: (orderId: string) => Promise<void>;
  /** Last completed tickets (ready / served), newest first */
  completed: Order[];
  loadCompleted: () => Promise<void>;
}

export const useKdsStore = create<KdsState>((set, get) => ({
  orders: {},
  connected: false,
  conn: "connecting",
  loaded: false,
  completed: [],

  byStatus: (status) =>
    Object.values(get().orders)
      .filter((o) => o.status === status)
      .sort((a, b) => toMs(a.created_at) - toMs(b.created_at)),

  setConnected: (v) => set({ connected: v, conn: v ? "live" : "reconnecting" }),
  setConn: (conn) => set({ conn, connected: conn === "live" }),

  upsertOrder: (order) => set((s) => ({ orders: { ...s.orders, [order.id]: order } })),

  loadOrders: async () => {
    try {
      // Only what the kitchen still cares about – not the whole history
      const pages = await Promise.all(
        ACTIVE.map((st) => api.get<{ items: Order[] }>(`/orders/?status=${st}&page_size=100`)),
      );
      const map: Record<string, Order> = {};
      for (const page of pages) for (const o of page.items) map[o.id] = o;
      set({ orders: map, loaded: true });
    } catch {
      /* swallow – will retry on reconnect */
    }
  },

  updateStatus: async (orderId, status) => {
    const updated = await api.patch<Order>(`/orders/${orderId}/status`, { status });
    get().upsertOrder(updated);
  },

  toggleItem: async (orderId, itemId, done) => {
    const before = get().orders[orderId];
    if (before) {
      const stamp = done ? new Date().toISOString() : null;
      get().upsertOrder({ ...before, items: before.items.map((i) => (i.id === itemId ? { ...i, done_at: stamp } : i)) });
    }
    try {
      get().upsertOrder(await api.put<Order>(`/orders/${orderId}/items/${itemId}/done`, { done }));
    } catch (e) {
      if (before) get().upsertOrder(before);
      throw e;
    }
  },

  undo: async (orderId) => {
    const updated = await api.post<Order>(`/orders/${orderId}/undo`, {});
    get().upsertOrder(updated);
    set((s) => ({ completed: s.completed.map((o) => (o.id === updated.id ? updated : o)) }));
  },

  loadCompleted: async () => {
    const list = await api.get<Order[]>("/orders/completed?limit=20");
    set({ completed: list });
  },
}));

/* --------------------------------------------------------------------------
 * Live connection (call once at mount): replays what was missed after a reconnect,
 * reloads everything only when the server says the gap is too big.
 * -------------------------------------------------------------------------- */
export type KdsEvent = OrderWsEvent & { new_status?: OrderStatus; undo?: boolean };
const listeners = new Set<(evt: KdsEvent) => void>();

/** Hear every live event the board receives (settings, menu, …). Returns the unsubscribe. */
export function onKdsEvent(fn: (evt: KdsEvent) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function handleKdsEvent(evt: KdsEvent) {
  for (const fn of listeners) fn(evt);
  const store = useKdsStore.getState();
  if (evt.order) store.upsertOrder(evt.order);
  else if (evt.event === "order_closed" && evt.order_id && evt.new_status) {
    const existing = store.orders[evt.order_id];
    if (existing) store.upsertOrder({ ...existing, status: evt.new_status });
  } else if (evt.event === "order_split" || evt.event === "order_moved") void store.loadOrders();
}

export function connectKdsSocket() {
  const live = connectRealtime({
    url: staffSocketUrl,
    onEvent: (evt) => handleKdsEvent(evt as unknown as OrderWsEvent),
    onResync: () => void useKdsStore.getState().loadOrders(),
    onState: (conn) => useKdsStore.getState().setConn(conn),
  });
  return () => live.close();
}
