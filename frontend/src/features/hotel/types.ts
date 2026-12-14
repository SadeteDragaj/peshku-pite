/* Types for the hotel guest app – mirror backend/app/schemas/{guest,order}.py. Menu, cart lines and
 * option groups are the same as at a restaurant table. */

import type { Order, Tab } from "../tablet/types";

export type HotelLang = "en" | "sq" | "de";

/** The stay this phone is signed in to (POST …/verify, GET …/stay). */
export interface Stay {
  room_number: number;
  guest_last_name: string;
  checkout_at: string;
  stay_token: string;
  /** An order can be scheduled from this many minutes ahead */
  delivery_lead_min: number;
}

export interface Room {
  id: string;
  number: number;
  session_id: string;
  ordering_paused?: boolean;
}

/** room: on the room's bill · card / door: card or cash, when the tray arrives */
export type HotelPayment = "room" | "card" | "door";

export interface HotelOrder extends Order {
  preparing_at?: string | null;
  ready_at?: string | null;
  picked_up_at?: string | null;
  served_at?: string | null;
  /** null = as soon as possible */
  deliver_at?: string | null;
  start_at?: string;
  payment_method?: HotelPayment | "";
}

export interface HotelTab extends Omit<Tab, "orders"> {
  orders: HotelOrder[];
  /** Still on the room's bill: orders paid at the door are in the total but not here */
  due: number;
}
