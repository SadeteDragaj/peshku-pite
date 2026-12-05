/* Live order tracker: Pranuar → Në përgatitje → Gati, plus orders still waiting on the tablet. */

import { Link } from "react-router-dom";
import { toDate } from "../../lib/time";
import { cartTotal, eur, fromPrice, isOrderable, itemName, round2 } from "./pricing";
import { useTablet } from "./store";
import type { MenuItem, Order, OrderStatus } from "./types";
import { BackButton, BillButton, CallWaiterButton, DishPhoto, Icon, PoweredBy, TableChip, darkBtn, usePath, useSentName, useT } from "./ui";
import { useAddFlow } from "./useAddFlow";

export const hhmm = (iso: string) =>
  toDate(iso).toLocaleTimeString("sq-AL", { hour: "2-digit", minute: "2-digit", hour12: false });

const orderTotal = (o: Order) => round2(o.items.reduce((s, i) => s + i.subtotal, 0));
const RANK: Record<OrderStatus, number> = { pending: 0, preparing: 1, ready: 2, served: 3, voided: -1 };

/** The three steps the guest sees. The server has the order as soon as it exists, so "received" is always done. */
export function trackerSteps(status: OrderStatus): { done: boolean; active: boolean }[] {
  const r = RANK[status];
  return [0, 1, 2].map((i) => ({ done: i === 0 || i < r || r === 3, active: i === r && i > 0 && r < 3 }));
}

/** Short order number for the guest ("#A3F2"). */
const shortId = (id: string) => id.replace(/-/g, "").slice(-4).toUpperCase();

export default function StatusScreen() {
  const t = useT();
  const tab = useTablet((s) => s.tab);
  const queued = useTablet((s) => s.outbox);
  const rejected = useTablet((s) => s.rejected);
  const dismissRejected = useTablet((s) => s.dismissRejected);
  const retryQueued = useTablet((s) => s.retryQueued);
  const lang = useTablet((s) => s.lang);
  const path = usePath();
  const sentName = useSentName();
  const { openItem, overlays } = useAddFlow();

  const orders = tab?.orders ?? [];
  // Feature the newest order that isn't served yet; otherwise the newest overall.
  const featured = [...orders].reverse().find((o) => o.status !== "served") ?? orders[orders.length - 1];
  const others = orders.filter((o) => o !== featured).reverse();

  return (
    <div className="flex h-full flex-col bg-guest-bg">
      <header className="flex h-[64px] flex-none items-center gap-3 border-b border-guest-line bg-guest-card px-3 md:h-[85px] md:gap-4 md:px-6">
        <BackButton to={path("menu")} label={t.menu} />
        <h1 className="min-w-0 flex-1 truncate font-display text-xl font-bold tracking-tight md:text-[26px]">{t.statusTitle}</h1>
        <TableChip />
      </header>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 md:p-6 lg:flex-row lg:gap-6 lg:overflow-hidden">
        <section className="scroll-thin flex min-w-0 flex-none flex-col gap-4 lg:flex-1 lg:overflow-y-auto lg:pr-1">
          {rejected && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[20px] border border-guest-error/30 bg-guest-error-tint px-4 py-4 md:px-6">
              <Icon.Info size={22} className="flex-none text-guest-error" />
              <p className="min-w-[200px] flex-1 text-base font-semibold text-guest-error">{t.orderRejected}</p>
              <Link to={path("review")} onClick={dismissRejected} className={`${darkBtn} h-11 px-4 text-[15px]`}>
                {t.review}
              </Link>
            </div>
          )}

          {queued.map((q) => (
            <div
              key={q.key}
              data-testid="queued-order"
              className="flex flex-col gap-2 rounded-[20px] border-2 border-dashed border-guest-line bg-guest-card px-4 py-4 md:px-6 md:py-5"
            >
              <div className="flex flex-wrap items-center gap-3">
                <Icon.Clock size={22} className="flex-none animate-pulse text-guest-muted" />
                <span className="flex-1 font-display text-xl font-bold">{t.queuedTitle}</span>
                <span className="rounded-full bg-guest-chip px-3 py-1 text-sm font-bold text-guest-muted">{t.queuedBadge}</span>
                <span className="text-[17px] font-bold">{eur(cartTotal(q.lines))}</span>
              </div>
              <p className="text-[15px] text-guest-muted">{t.queuedBody}</p>
              <span className="line-clamp-2 text-[15px]">{q.lines.map((l) => `${l.qty}× ${itemName(l.item, lang)}`).join(" · ")}</span>
              <button onClick={retryQueued} className="self-start text-[15px] font-bold underline underline-offset-2">
                {t.sendNow}
              </button>
            </div>
          ))}

          {featured ? (
            <Tracker order={featured} />
          ) : (
            queued.length === 0 && (
              <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-3 rounded-3xl border border-guest-line bg-guest-card p-6 text-center">
                <Icon.Clock size={48} className="text-guest-faint" />
                <h2 className="font-display text-[28px] font-bold">{t.noOrdersTitle}</h2>
                <p className="max-w-sm text-[17px] text-guest-muted">{t.noOrdersBody}</p>
              </div>
            )
          )}

          {others.map((order) => (
            <div key={order.id} className="flex items-center gap-3 rounded-[20px] border border-guest-line bg-guest-card px-4 py-3.5 md:px-6">
              <span
                className={`flex h-9 w-9 flex-none items-center justify-center rounded-full ${
                  order.status === "served" ? "bg-guest-accent text-guest-accent-ink" : "bg-guest-chip text-guest-muted"
                }`}
              >
                {order.status === "served" ? <Icon.Check size={18} /> : <Icon.Clock size={18} />}
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-[15px] font-bold">
                  {t.orderLabel} #{shortId(order.id)} · {t.statusName[order.status]} {hhmm(order.updated_at)}
                </span>
                <span className="line-clamp-1 text-sm text-guest-muted">
                  {order.items.map((i) => `${i.quantity}× ${sentName(i)}`).join(" · ")}
                </span>
              </div>
              <span className="text-base font-bold">{eur(orderTotal(order))}</span>
            </div>
          ))}
        </section>

        <aside className="flex flex-none flex-col gap-3 lg:w-[360px] lg:gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            <CallWaiterButton className="h-[72px] rounded-[20px] text-lg lg:h-[84px]" />
            <BillButton className="h-[72px] rounded-[20px] text-lg lg:h-[84px]" />
          </div>
          {featured?.status === "served" && <Suggestion onPick={openItem} />}
          <Link
            to={path("bill")}
            className="flex items-center justify-between rounded-[20px] border border-guest-line bg-guest-card px-5 py-4"
          >
            <span className="flex flex-col">
              <span className="text-sm text-guest-muted">{t.tabSoFar}</span>
              <span className="font-display text-2xl font-bold">{eur(tab?.total ?? 0)}</span>
            </span>
            <span className="flex items-center gap-1 text-[15px] font-bold">
              {t.viewBill} <Icon.Arrow size={18} />
            </span>
          </Link>
          <div className="hidden flex-1 lg:block" />
          <Link to={path("menu")} className={`${darkBtn} h-16 text-lg md:h-[68px]`}>
            <Icon.Plus size={22} /> {t.orderSomethingElse}
          </Link>
          <PoweredBy className="text-center" />
        </aside>
      </div>
      {overlays}
    </div>
  );
}

function Tracker({ order }: { order: Order }) {
  const t = useT();
  const sentName = useSentName();
  const steps = trackerSteps(order.status);
  const served = order.status === "served";
  const labels = [t.stepReceived, t.stepPreparing, served ? t.stepServed : t.stepReady];
  const minutes = Math.max(1, Math.round((toDate(order.updated_at).getTime() - toDate(order.created_at).getTime()) / 60000));

  return (
    <div data-testid="tracker" className="flex flex-col gap-5 rounded-3xl border border-guest-line bg-guest-card p-5 md:gap-6 md:p-7">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-bold uppercase tracking-[0.1em] text-guest-muted">
          {t.orderLabel} #{shortId(order.id)} · {t.sentLabel} {hhmm(order.created_at)}
        </span>
        <h2 className="font-display text-[28px] font-bold tracking-tight md:text-[36px]" aria-live="polite">
          {t.statusHeadline[order.status]}
        </h2>
        <p className="text-base text-guest-muted md:text-lg">{served ? t.servedIn(minutes) : t.liveUpdates}</p>
      </div>

      {order.status !== "voided" && (
        <ol className="grid grid-cols-3" aria-label={t.status}>
          {steps.map(({ done, active }, i) => (
            <li key={i} aria-current={active ? "step" : undefined} data-state={done ? "done" : active ? "active" : "todo"} className="flex flex-col gap-2.5">
              <div className="flex items-center">
                {done ? (
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-guest-accent text-guest-accent-ink md:h-12 md:w-12">
                    <Icon.Check size={22} />
                  </span>
                ) : active ? (
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full border-[3px] border-guest-ink md:h-12 md:w-12">
                    <span className="h-3.5 w-3.5 animate-pulse rounded-full bg-guest-ink" />
                  </span>
                ) : (
                  <span className="h-10 w-10 flex-none rounded-full border-[3px] border-guest-line md:h-12 md:w-12" />
                )}
                {i < steps.length - 1 && <span className={`h-1 flex-1 rounded-full ${steps[i + 1].done ? "bg-guest-ink" : "bg-guest-line"}`} />}
              </div>
              <span className={`pr-1 text-sm font-bold leading-tight sm:text-base md:text-lg ${done || active ? "" : "text-guest-faint"}`}>
                {labels[i]}
              </span>
              <span className="text-xs text-guest-muted md:text-sm">
                {i === 0 ? hhmm(order.created_at) : done || active ? hhmm(order.updated_at) : "—"}
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-col divide-y divide-guest-line border-t border-guest-line">
        {order.items.map((i) => (
          <div key={i.id} className="flex gap-3 py-2.5">
            <span className="w-8 flex-none font-bold text-guest-muted">{i.quantity}×</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">
                {sentName(i)}
                {i.size && ` · ${i.size}`}
              </span>
              {(i.addons.length > 0 || i.special_instructions) && (
                <span className="text-sm text-guest-muted">
                  {[...i.addons.map((a) => `+ ${a.name}`), i.special_instructions && `“${i.special_instructions}”`].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
            <span className="font-semibold">{eur(i.subtotal)}</span>
          </div>
        ))}
        {order.notes && <p className="py-2.5 text-sm text-guest-muted">“{order.notes}”</p>}
        <div className="flex items-baseline justify-between pt-3">
          <span className="text-lg font-bold">{t.total}</span>
          <span className="font-display text-2xl font-bold">{eur(orderTotal(order))}</span>
        </div>
      </div>
    </div>
  );
}

/** After the meal: one popular dish they haven't had yet (dessert-like categories first). */
function Suggestion({ onPick }: { onPick: (i: MenuItem) => void }) {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const menu = useTablet((s) => s.menu);
  const tab = useTablet((s) => s.tab);
  const had = new Set((tab?.orders ?? []).flatMap((o) => o.items.map((i) => i.menu_item_id)));
  const sweet = /ëmbël|dessert|sweet|ëmbëlsir/i;
  const pick = [...(menu ?? [])]
    .sort((a, b) => Number(sweet.test(b.name + b.name_en)) - Number(sweet.test(a.name + a.name_en)))
    .flatMap((c) => c.items)
    .find((i) => isOrderable(i) && !had.has(i.id) && !i.is_alcoholic && (i.is_popular || i.is_signature));
  if (!pick) return null;
  return (
    <button onClick={() => onPick(pick)} className="flex items-center gap-3.5 rounded-[20px] border border-guest-line bg-guest-card p-3 text-left">
      <DishPhoto item={pick} className="h-16 w-16 flex-none rounded-xl" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs font-bold uppercase tracking-wider text-guest-muted">{t.youMightLike}</span>
        <span className="truncate font-bold">{itemName(pick, lang)}</span>
        <span className="text-sm text-guest-muted">{eur(fromPrice(pick))}</span>
      </span>
      <span className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-guest-accent text-guest-accent-ink">
        <Icon.Plus size={20} />
      </span>
    </button>
  );
}
