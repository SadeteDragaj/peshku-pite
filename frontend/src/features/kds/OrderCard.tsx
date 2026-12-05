/* One kitchen ticket: table, timer (amber / red after the restaurant's thresholds), items to tick
 * off with modifiers and notes, and one big button that moves it forward. Hold the button to undo. */

import { toMs } from "../../lib/time";
import { shortId, usePress } from "../staff/kit";
import type { Order, OrderItem, OrderStatus } from "./types";

interface Props {
  order: Order;
  onUpdateStatus: (orderId: string, status: OrderStatus) => void;
  /** Kitchen, owners and managers start / finish tickets; waiters only watch */
  canPrep?: boolean;
  /** Waiters, owners and managers may mark a ready ticket served */
  canServe?: boolean;
  /** Show only this station's lines ("all" = every line) */
  station?: string;
  /** Current time, passed in so all tickets tick together */
  now?: number;
  warnMin?: number;
  lateMin?: number;
  stationName?: (code: string) => string;
  onToggleItem?: (orderId: string, itemId: string, done: boolean) => void;
  onUndo?: (order: Order) => void;
  /** Arrived in the last moments: highlighted until someone starts it */
  fresh?: boolean;
  waiterName?: string;
}

/** Below amber, amber, red – also different in lightness, not only hue. */
export function ageBand(minutes: number, warn = 8, late = 15) {
  if (minutes >= late) return { level: "late" as const, pill: "bg-status-alert text-white" };
  if (minutes >= warn) return { level: "warn" as const, pill: "bg-status-preparing text-guest-ink" };
  return { level: "ok" as const, pill: "bg-guest-chip text-guest-ink" };
}

export const visibleItems = (order: Order, station = "all"): OrderItem[] =>
  station === "all" ? order.items : order.items.filter((i) => (i.station ?? "kitchen") === station);

const NEXT: Partial<Record<OrderStatus, { to: OrderStatus; label: string; cls: string }>> = {
  pending: { to: "preparing", label: "Fillo përgatitjen", cls: "bg-guest-ink text-white" },
  preparing: { to: "ready", label: "Shëno gati", cls: "bg-[#C8F135] text-guest-ink" },
  ready: { to: "served", label: "U shërbye", cls: "bg-white text-guest-ink border-t border-guest-line" },
};

const WATCH_LABEL: Partial<Record<OrderStatus, string>> = { pending: "Në radhë", preparing: "Në përgatitje", ready: "Gati" };

const HEADER: Partial<Record<OrderStatus, string>> = {
  pending: "bg-[#E3ECFB]",
  preparing: "bg-white",
  ready: "bg-[#DDF3E4]",
};

export default function OrderCard({
  order,
  onUpdateStatus,
  canPrep = true,
  canServe = false,
  station = "all",
  now = Date.now(),
  warnMin = 8,
  lateMin = 15,
  stationName = (c) => c,
  onToggleItem,
  onUndo,
  fresh = false,
  waiterName,
}: Props) {
  const minutes = Math.max(0, Math.floor((now - toMs(order.created_at)) / 60000));
  const band = ageBand(minutes, warnMin, lateMin);
  const items = visibleItems(order, station);
  const done = items.filter((i) => i.done_at).length;
  const table = order.table_number ?? "–";
  const next = NEXT[order.status];
  const mayAct = next && (next.to === "served" ? canServe : canPrep);
  const press = usePress(
    () => next && mayAct && onUpdateStatus(order.id, next.to),
    () => canPrep && onUndo?.(order),
  );
  const late = band.level === "late" && order.status !== "ready";

  return (
    <article
      data-testid="ticket"
      data-status={order.status}
      aria-label={`Tavolina ${table}`}
      className={`flex flex-col overflow-hidden rounded-2xl bg-white text-guest-ink ${
        fresh && order.status === "pending" ? "ring-4 ring-[#C8F135]" : late ? "ring-[3px] ring-status-alert" : ""
      }`}
    >
      <header className={`flex items-center gap-2 px-4 py-2.5 ${fresh && order.status === "pending" ? "bg-[#F1FBD4]" : HEADER[order.status] ?? "bg-white"}`}>
        <span className="font-display text-[28px] font-bold leading-none">T{table}</span>
        {fresh && order.status === "pending" && (
          <span className="rounded-md bg-[#C8F135] px-1.5 py-0.5 text-[11px] font-extrabold tracking-wider">E RE</span>
        )}
        <span className="flex-1" />
        <span className={`rounded-lg px-2.5 py-1 text-[15px] font-bold tabular-nums ${order.status === "ready" ? "bg-white/80" : band.pill}`}>
          {minutes} min
        </span>
      </header>
      <div className="flex justify-between px-4 pt-1.5 text-[13px] font-semibold text-guest-muted">
        <span>
          {shortId(order.id)}
          {waiterName && ` · ${waiterName}`}
        </span>
        <span>
          {done}/{items.length} gati
        </span>
      </div>
      <ul className="flex flex-col gap-1 px-2 py-2">
        {items.map((i) => {
          const ticked = !!i.done_at;
          const extras = [i.size, ...(i.addons ?? []).map((a) => a.name)].filter(Boolean).join(" · ");
          const canTick = canPrep && !!onToggleItem && order.status !== "ready";
          return (
            <li key={i.id} className={`flex gap-2.5 rounded-xl px-2 py-1.5 ${ticked ? "bg-guest-bg" : ""}`}>
              <button
                role="checkbox"
                aria-checked={ticked}
                aria-label={`${i.quantity}× ${i.name ?? ""} gati`}
                disabled={!canTick}
                onClick={() => onToggleItem?.(order.id, i.id, !ticked)}
                className={`mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-md border-2 ${
                  ticked ? "border-guest-ink bg-[#C8F135]" : "border-guest-faint bg-white"
                } disabled:opacity-60`}
              >
                {ticked && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" aria-hidden="true">
                    <path d="M5 12l5 5L20 7" />
                  </svg>
                )}
              </button>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={`text-[17px] font-bold leading-snug ${ticked ? "text-guest-faint line-through" : ""}`}>
                  {i.quantity}× {i.name}{" "}
                  {station === "all" && <span className="text-xs font-semibold text-guest-muted no-underline">{stationName(i.station ?? "kitchen")}</span>}
                </span>
                {extras && <span className={`text-sm ${ticked ? "text-guest-faint" : "text-guest-muted"}`}>{extras}</span>}
                {i.special_instructions && (
                  <span className="self-start rounded-md bg-[#FCF0D6] px-1.5 py-0.5 text-sm font-bold text-[#9A5B00]">! {i.special_instructions}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {order.notes && (
        <p className="mx-3 mb-2 rounded-lg bg-[#FCF0D6] px-2.5 py-1.5 text-sm font-bold text-[#9A5B00]">Shënim: {order.notes}</p>
      )}
      <div className="flex-1" />
      {mayAct && next ? (
        <button
          {...press}
          title={canPrep ? "Mbaj shtypur për ta kthyer një hap mbrapa" : undefined}
          className={`h-14 select-none text-lg font-bold active:brightness-95 ${next.cls}`}
        >
          {next.label}
        </button>
      ) : (
        <span className="flex h-12 items-center justify-center border-t border-guest-line text-[15px] font-semibold text-guest-muted">
          {canPrep && order.status === "ready" ? "Pret kamarierin" : WATCH_LABEL[order.status] ?? ""}
        </span>
      )}
    </article>
  );
}
