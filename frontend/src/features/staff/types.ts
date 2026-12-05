/* API shapes for the staff dashboards – mirror backend app/schemas/{waiter,reports}.py */

import type { Order } from "../kds/types";
import type { TableState } from "./kit";

export type { Order };

export interface Station {
  code: string;
  name: string;
}

export interface OpsSettings {
  kitchen_warn_min: number;
  kitchen_late_min: number;
  ticket_target_min: number;
  stations: Station[];
}

export interface FloorRequest {
  id: string;
  kind: "waiter" | "water" | "bill";
  payment_method: "" | "cash" | "card";
  created_at: string;
  acknowledged_by: string | null;
  acknowledged_name: string;
  acknowledged_at: string | null;
}

export interface FloorTable {
  id: string;
  number: number;
  seats: number;
  branch_id: string;
  zone_id: string | null;
  zone_name: string;
  waiter_id: string | null;
  waiter_name: string;
  waiter_initials: string;
  state: TableState;
  since: string | null;
  seated_at: string | null;
  total: number;
  orders: Order[];
  requests: FloorRequest[];
  ordering_paused: boolean;
  rating: number | null;
}

export interface Totals {
  revenue: number;
  orders: number;
  avg_order: number;
  kitchen_min: number | null;
}

export interface SeriesPoint {
  label: string;
  revenue: number;
  orders: number;
  compare: number | null;
  weekend: boolean;
}

export interface StationLoad {
  code: string;
  name: string;
  queue: number;
  avg_min: number | null;
}

export interface LiveBoard {
  now: string;
  today: Totals;
  last_week: Totals;
  ticket_target_min: number;
  tables_total: number;
  tables_busy: number;
  tables_waiting_food: number;
  open_calls: number;
  active_orders: number;
  longest_waiting: { order_id: string; table_number: number | null; status: string; minutes: number; summary: string }[];
  stations: StationLoad[];
  hourly: SeriesPoint[];
  latest_closure: {
    table_number: number | null;
    total: number;
    payment_method: string;
    minutes: number | null;
    rating: number | null;
    by: string;
    closed_at: string;
  } | null;
  staff: { id: string; name: string; initials: string; role: string; online: boolean; last_seen_at: string | null; table_numbers: number[] }[];
}

export interface ItemRank {
  menu_item_id: string;
  name: string;
  quantity: number;
  revenue: number;
}

export interface Report {
  period: "day" | "week" | "month";
  start: string;
  end: string;
  totals: Totals;
  previous: Totals;
  series: SeriesPoint[];
  best_sellers: ItemRank[];
  worst_sellers: ItemRank[];
  heatmap: number[][];
  heatmap_from: string;
  stations: StationLoad[];
  by_waiter: { waiter_id: string | null; name: string; orders: number; revenue: number }[];
}

export interface Zone {
  id: string;
  name: string;
  sort_order: number;
  branch_id: string;
}

/** GET /tables/ (backend app/api/tables.py TableRead) */
export interface AdminTable {
  id: string;
  number: number;
  seats: number;
  occupied: boolean;
  assigned_waiter_id: string | null;
  ordering_paused: boolean;
  zone_id: string | null;
}

/** GET /tables/tablets – the link a table's tablet (and its QR code) opens */
export interface TabletSetup {
  number: number;
  device_key: string;
  tablet_path: string;
}

/** GET /restaurant/billing */
export interface Billing {
  plan: string;
  status: string;
  trial_ends_at: string | null;
  currency: string;
}
