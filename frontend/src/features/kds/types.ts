/* Shared types for the Kitchen Display System. */

export type OrderStatus = "pending" | "preparing" | "ready" | "served" | "voided";

export interface OrderItem {
  id: string;
  menu_item_id: string;
  /** Item name snapshot (older orders / stories may not have it) */
  name?: string;
  /** "kitchen" | "bar" – drives the KDS filter */
  station?: string;
  size?: string;
  addons?: { id: string; name: string; price: number; group?: string }[];
  quantity: number;
  unit_price: number;
  subtotal: number;
  special_instructions: string;
  /** Ticked off on the kitchen display */
  done_at?: string | null;
}

export interface Order {
  id: string;
  table_id: string;
  table_number?: number | null;
  session_id?: string;
  status: OrderStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  preparing_at?: string | null;
  ready_at?: string | null;
  served_at?: string | null;
  picked_up_by?: string | null;
  picked_up_at?: string | null;
  waiter_id?: string | null;
  /** Hotels: scheduled delivery (null = as soon as possible) and room | card | door ("" = on the bill) */
  deliver_at?: string | null;
  payment_method?: string;
  /** When the kitchen's clock starts – see schedule.ts */
  start_at?: string;
  items: OrderItem[];
}

/** Shape of WebSocket messages from the server (order events carry the full order). */
export interface OrderWsEvent {
  event: "order_created" | "order_status_changed" | "order_closed" | string;
  order?: Order;
  order_id?: string;
}

/** A station code from the restaurant's settings, or "all" */
export type StationFilter = string;
