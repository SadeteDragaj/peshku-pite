/* Hotel orders: scheduled delivery and how the guest pays. Restaurant orders have neither, so
 * every helper falls back to "ordered now, on the bill". */

import { toMs } from "../../lib/time";
import type { Order } from "./types";

/** When the kitchen's clock starts (the server works it out; older payloads: when it was ordered). */
export const startMs = (o: Order) => toMs(o.start_at ?? o.created_at);

/** Scheduled for later and not started: not late, not to be cooked yet. */
export const isUpcoming = (o: Order, now: number) => o.status === "pending" && !!o.deliver_at && startMs(o) > now;

/** What the person delivering has to collect ("" = nothing: it is on the bill). */
export const COLLECT: Record<string, string> = { card: "Merr pagesën me kartë", door: "Merr pagesën në para" };
