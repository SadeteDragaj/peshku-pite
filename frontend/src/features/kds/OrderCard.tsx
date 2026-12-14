/* One kitchen ticket: table, timer (amber / red after the restaurant's thresholds), items to tick
 * off with modifiers and notes, and one big button that moves it forward. Hold the button to undo. */

import { hhmm, shortId, usePress } from "../staff/kit";
import { COLLECT, startMs } from "./schedule";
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

/** Below amber, amber, terracotta – also different in lightness, not only hue. */
export function ageBand(minutes: number, warn = 8, late = 15) {
  if (minutes >= late) return { level: "late" as const, pill: "bg-kitchen-late text-kitchen-bg" };
  if (minutes >= warn) return { level: "warn" as const, pill: "bg-kitchen-preparing text-kitchen-bg" };
  return { level: "ok" as const, pill: "bg-kitchen-raised text-kitchen-ink" };
}

export const visibleItems = (order: Order, station = "all"): OrderItem[] =>
  station === "all" ? order.items : order.items.filter((i) => (i.station ?? "kitchen") === station);

const NEXT: Partial<Record<OrderStatus, { to: OrderStatus; label: string; cls: string }>> = {
  pending: { to: "preparing", label: "Fillo përgatitjen", cls: "bg-kitchen-ink text-kitchen-bg" },
  preparing: { to: "ready", label: "Shëno gati", cls: "bg-kitchen-ready text-kitchen-bg" },
  ready: { to: "served", label: "U shërbye", cls: "bg-kitchen-raised text-kitchen-ink" },
};

const WATCH_LABEL: Partial<Record<OrderStatus, string>> = { pending: "Në radhë", preparing: "Në përgatitje", ready: "Gati" };

/** The ticket's left edge: its state at a glance from across the kitchen. */
const EDGE: Partial<Record<OrderStatus, string>> = {
  pending: "before:bg-kitchen-new",
  preparing: "before:bg-kitchen-preparing",
  ready: "before:bg-kitchen-ready",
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
  const minutes = Math.max(0, Math.floor((now - startMs(order)) / 60000));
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
      className={`relative flex flex-col overflow-hidden rounded-[20px] bg-kitchen-card text-kitchen-ink before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${
        late ? "before:bg-kitchen-late" : EDGE[order.status] ?? ""
      } ${fresh && order.status === "pending" ? "ring-2 ring-kitchen-new" : late ? "ring-2 ring-kitchen-late" : ""}`}
    >
      <header className="flex items-center gap-2.5 pl-5 pr-3 pt-3">
        <span className="font-serif text-[32px] font-medium leading-none tracking-[-0.02em]">T{table}</span>
        {fresh && order.status === "pending" && (
          <span className="label-caps rounded-full bg-kitchen-new px-2.5 py-1 !text-[10px] text-kitchen-bg">E re</span>
        )}
        {order.deliver_at && (
          <span className="rounded-full border border-kitchen-line px-2.5 py-1 text-[14px] font-bold tabular-nums">Për {hhmm(order.deliver_at)}</span>
        )}
        <span className="flex-1" />
        <span className={`rounded-full px-3 py-1 text-[16px] font-bold tabular-nums ${order.status === "ready" ? "bg-kitchen-raised text-kitchen-ready" : band.pill}`}>
          {minutes} min
        </span>
      </header>
      <div className="flex justify-between pl-5 pr-4 pt-1.5 text-[13px] font-semibold text-kitchen-muted">
        <span>
          {shortId(order.id)}
          {waiterName && ` · ${waiterName}`}
        </span>
        <span>
          {done}/{items.length} gati
        </span>
      </div>
      <ul className="flex flex-col gap-1 py-2 pl-3 pr-2">
        {items.map((i) => {
          const ticked = !!i.done_at;
          const extras = [i.size, ...(i.addons ?? []).map((a) => a.name)].filter(Boolean).join(" · ");
          const canTick = canPrep && !!onToggleItem && order.status !== "ready";
          return (
            <li key={i.id} className={`flex gap-3 rounded-[14px] px-2 py-1.5 ${ticked ? "bg-kitchen-bg/60" : ""}`}>
              <button
                role="checkbox"
                aria-checked={ticked}
                aria-label={`${i.quantity}× ${i.name ?? ""} gati`}
                disabled={!canTick}
                onClick={() => onToggleItem?.(order.id, i.id, !ticked)}
                className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full border-2 ${
                  ticked ? "border-kitchen-ready bg-kitchen-ready text-kitchen-bg" : "border-kitchen-faint"
                } disabled:opacity-60`}
              >
                {ticked && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" aria-hidden="true">
                    <path d="M5 12l5 5L20 7" />
                  </svg>
                )}
              </button>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={`text-[18px] font-bold leading-snug ${ticked ? "text-kitchen-faint line-through" : ""}`}>
                  {i.quantity}× {i.name}{" "}
                  {station === "all" && <span className="text-xs font-semibold text-kitchen-muted no-underline">{stationName(i.station ?? "kitchen")}</span>}
                </span>
                {extras && <span className={`text-[15px] ${ticked ? "text-kitchen-faint" : "text-kitchen-muted"}`}>{extras}</span>}
                {i.special_instructions && (
                  <span className="self-start rounded-lg bg-kitchen-note/15 px-2 py-0.5 text-[15px] font-bold text-kitchen-note">! {i.special_instructions}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {order.notes && (
        <p className="mb-2 ml-4 mr-3 rounded-[12px] bg-kitchen-note/15 px-3 py-2 text-[15px] font-bold text-kitchen-note">Shënim: {order.notes}</p>
      )}
      {COLLECT[order.payment_method ?? ""] && (
        <p className="mb-2 ml-5 mr-3 text-[14px] font-semibold text-kitchen-muted">{COLLECT[order.payment_method ?? ""]}</p>
      )}
      <div className="flex-1" />
      {mayAct && next ? (
        <button
          {...press}
          title={canPrep ? "Mbaj shtypur për ta kthyer një hap mbrapa" : undefined}
          className={`m-2 mt-1 h-14 select-none rounded-full text-lg font-bold transition-[filter,transform] duration-200 active:scale-[0.99] active:brightness-90 ${next.cls}`}
        >
          {next.label}
        </button>
      ) : (
        <span className="mx-2 mb-2 flex h-12 items-center justify-center rounded-full bg-kitchen-bg/50 text-[15px] font-semibold text-kitchen-muted">
          {canPrep && order.status === "ready" ? "Pret kamarierin" : WATCH_LABEL[order.status] ?? ""}
        </span>
      )}
    </article>
  );
}
