/* What a waiter is told about, derived from the live floor: guests calling, bills asked for,
 * orders ready to take out. Each one shows who took it, so two waiters don't run to the same table. */

import { toMs } from "../../lib/time";
import { COLLECT } from "../kds/schedule";
import type { FloorTable } from "../staff/types";

export type NoticeKind = "ready" | "waiter" | "water" | "bill";

export interface Notice {
  /** Stable across reloads: the request or order id */
  id: string;
  kind: NoticeKind;
  table: FloorTable;
  at: string;
  /** Request id or order id the actions use */
  ref: string;
  /** Who acknowledged / picked it up ("" = nobody yet) */
  takenBy: string;
  takenById: string | null;
  detail: string;
  paymentMethod?: "" | "cash" | "card";
}

export const NOTICE_TEXT: Record<NoticeKind, string> = {
  ready: "Ushqimi gati",
  waiter: "Thërret kamarierin",
  water: "Kërkon ujë",
  bill: "Kërkon llogarinë",
};

/** Mine = tables assigned to me, plus tables nobody has (someone must go). */
export const isMine = (t: FloorTable, me: string | null) => !t.waiter_id || t.waiter_id === me;

export function notices(floor: FloorTable[], names: Record<string, string> = {}): Notice[] {
  const out: Notice[] = [];
  for (const t of floor) {
    for (const r of t.requests)
      out.push({
        id: r.id,
        kind: r.kind,
        table: t,
        at: r.created_at,
        ref: r.id,
        takenBy: r.acknowledged_by ? r.acknowledged_name || names[r.acknowledged_by] || "Dikush" : "",
        takenById: r.acknowledged_by,
        detail: r.kind === "bill" ? (r.payment_method === "cash" ? "Para në dorë" : r.payment_method === "card" ? "Me kartë" : "") : "",
        paymentMethod: r.payment_method,
      });
    for (const o of t.orders)
      if (o.status === "ready")
        out.push({
          id: o.id,
          kind: "ready",
          table: t,
          at: o.ready_at ?? o.updated_at,
          ref: o.id,
          takenBy: o.picked_up_by ? names[o.picked_up_by] || "Dikush" : "",
          takenById: o.picked_up_by ?? null,
          detail: [o.items.map((i) => `${i.quantity}× ${i.name ?? ""}`).join(", "), COLLECT[o.payment_method ?? ""]].filter(Boolean).join(" · "),
        });
  }
  // Untaken first, then oldest first: what waits longest is most urgent
  return out.sort((a, b) => Number(!!a.takenBy) - Number(!!b.takenBy) || toMs(a.at) - toMs(b.at));
}

/** Badge: notices on my tables nobody has taken yet. */
export const unseenCount = (list: Notice[], me: string | null) => list.filter((n) => !n.takenBy && isMine(n.table, me)).length;

/** Zones in floor order; tables without a zone go under "Salla". */
export function byZone(floor: FloorTable[]): { name: string; tables: FloorTable[] }[] {
  const zones = new Map<string, FloorTable[]>();
  for (const t of [...floor].sort((a, b) => a.number - b.number)) {
    const name = t.zone_name || "Salla";
    zones.set(name, [...(zones.get(name) ?? []), t]);
  }
  return [...zones].map(([name, tables]) => ({ name, tables }));
}

/** Items still to bring out (ready orders) – for the "Mark served (n items)" button. */
export const readyItems = (t: FloorTable) =>
  t.orders.filter((o) => o.status === "ready").reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0);

export const unfinished = (t: FloorTable) => t.orders.filter((o) => o.status !== "served" && o.status !== "voided");
