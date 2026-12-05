/* Manager board API shapes (backend/app/schemas/manager.py). */

export type StaffRole = "owner" | "manager" | "waiter" | "kitchen";

export interface StaffMember {
  id: string;
  email: string;
  full_name: string;
  role: StaffRole;
  active: boolean;
  created_at: string;
  table_numbers: number[];
  branch_ids: string[]; // empty = every branch
}

export interface ManagerTable {
  id: string;
  number: number;
  seats: number;
  occupied: boolean;
  assigned_waiter_id: string | null;
  assigned_waiter_name: string;
  ordering_paused: boolean;
  open_orders: number;
  pending_total: number;
}

export interface DaySummary {
  day: string;
  revenue: number;
  orders: number;
  avg_order: number;
  items_sold: number;
  tabs: number;
  voided_orders: number;
  voided_value: number;
  open_orders: number;
  open_requests: number;
  avg_rating: number | null;
  reviews: number;
  by_hour: { hour: number; revenue: number; orders: number }[];
  by_waiter: { waiter_id: string | null; name: string; revenue: number; orders: number }[];
  top_items: { name: string; quantity: number; revenue: number }[];
  last_7_days: { day: string; revenue: number; orders: number }[];
}

export interface Review {
  id: string;
  table_number: number | null;
  rating: number;
  tags: string[];
  comment: string;
  created_at: string;
}

export interface ReviewsOverview {
  count: number;
  average: number | null;
  distribution: number[];
  top_tags: { tag: string; count: number }[];
  reviews: Review[];
}

export interface Invite {
  id: string;
  email: string;
  role: StaffRole;
  branch_ids: string[];
  expires_at: string;
  created_at: string;
  url?: string; // only right after creating it
}

export interface Device {
  id: string;
  kind: "kitchen" | "table";
  name: string;
  branch_id: string;
  table_id: string | null;
  paired_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface PairingCode {
  device: Device;
  code: string;
  expires_at: string;
}
