/* Where an order is: received → being prepared → ready → on its way → delivered. */

import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toMs } from "../../lib/time";
import { eur } from "../tablet/pricing";
import { useHotel } from "./store";
import { clock, dayName, expectedMs, isScheduled, stepOf } from "./time";
import type { HotelOrder } from "./types";
import { Label, PageTop, TabBar, Title, panel, primaryBtn, useDishText, useHome, useNow, useT, useZone } from "./ui";

export const orderTotal = (o: HotelOrder) => o.items.reduce((sum, i) => sum + i.subtotal, 0);

/** "1× Flija, 2× Espresso" in the guest's language (an order itself only carries the Albanian name). */
export function useOrderItems() {
  const dish = useDishText();
  const menu = useHotel((s) => s.menu);
  const items = new Map((menu ?? []).flatMap((c) => c.items).map((i) => [i.id, i]));
  return (o: HotelOrder) =>
    o.items
      .map((i) => {
        const known = items.get(i.menu_item_id);
        return `${i.quantity}× ${known ? dish.name(known) : i.name}`;
      })
      .join(", ");
}

export default function TrackingScreen() {
  const t = useT();
  const home = useHome();
  const [params] = useSearchParams();
  const tab = useHotel((s) => s.tab);
  const queued = useHotel((s) => s.outbox.length);
  const wanted = params.get("order");
  const orders = tab?.orders ?? [];
  const open = orders.filter((o) => stepOf(o) < 4);
  const order = wanted ? orders.find((o) => o.id === wanted) : (open[open.length - 1] ?? orders[orders.length - 1]);

  // Being picked up by the waiter isn't announced to the room: look a little more often
  const ready = order?.status === "ready";
  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => void useHotel.getState().refreshTab(), 15_000);
    return () => window.clearInterval(timer);
  }, [ready]);

  let body;
  if (!wanted && queued > 0) body = <Plain title={t.queued} text={t.queuedBody} />;
  else if (!tab) body = <p className="px-5 text-guest-muted">{t.loading}</p>;
  else if (order) body = <Progress order={order} others={open.filter((o) => o.id !== order.id)} />;
  else if (wanted) body = <Plain title={t.cancelled} text={t.cancelledBody} />;
  else {
    body = (
      <>
        <Plain title={t.noOrders} text={t.noOrdersBody} />
        <div className="px-5">
          <Link to={`${home}/menu`} className={primaryBtn}>
            {t.orderNow}
          </Link>
        </div>
      </>
    );
  }
  return (
    <div className="pb-[190px]">
      <PageTop to={home}>{order && t.orderNo(`#${order.id.slice(0, 4).toUpperCase()}`)}</PageTop>
      {body}
      <TabBar />
    </div>
  );
}

const Plain = ({ title, text }: { title: string; text: string }) => (
  <div className="px-5 pb-6 pt-6">
    <Title>{title}</Title>
    <p className="mt-3 text-[16px] leading-relaxed text-guest-muted">{text}</p>
  </div>
);

function Progress({ order, others }: { order: HotelOrder; others: HotelOrder[] }) {
  const t = useT();
  const home = useHome();
  const zone = useZone();
  const now = useNow();
  const lang = useHotel((s) => s.lang);
  const lead = useHotel((s) => s.stay?.delivery_lead_min ?? 30);
  const orderItems = useOrderItems();
  const step = stepOf(order);
  const scheduled = isScheduled(order, now);
  const expected = expectedMs(order, lead);
  const day = dayName(expected, now, lang, t, zone);
  const times = [order.created_at, order.preparing_at, order.ready_at, order.picked_up_at, order.served_at];
  const big = step === 4 && order.served_at ? toMs(order.served_at) : expected;
  const caption =
    step === 4
      ? t.deliveredAt
      : order.deliver_at && (scheduled || now < expected)
        ? `${t.chosenTime} · ${day}`
        : now > expected
          ? t.anyMoment
          : t.expected;

  return (
    <>
      <div className="px-6 pt-2 text-center">
        <Label className="!text-guest-accent">{t.thankYou}</Label>
        <Title className="mt-2.5 text-[36px]">{scheduled ? t.headlineScheduled : t.headline[step]}</Title>
        <p className="mt-5 font-display text-[68px] font-medium lining-nums leading-none tabular-nums">{clock(big, zone)}</p>
        <p className="mt-2 text-[14px] text-guest-muted">{caption}</p>
      </div>

      <ol className={`${panel} mx-5 mt-7 px-5 pb-1 pt-5`}>
        {t.steps.map(([title, sub], i) => {
          const [name, text] = i === 0 && scheduled ? t.scheduledStep : [title, sub];
          const at = times[i];
          const now_ = i === step && step < 4;
          const done = i < step || step === 4;
          return (
            <li key={title} aria-current={i === step ? "step" : undefined} className="flex gap-4">
              <div className="flex w-[22px] flex-none flex-col items-center">
                <span
                  className={`h-[22px] w-[22px] flex-none rounded-full ${
                    now_ ? "bg-guest-accent shadow-[0_0_0_5px_var(--g-accent-tint)]" : done ? "bg-guest-ink" : "border-[1.5px] border-guest-line"
                  }`}
                />
                {i < 4 && <span className={`min-h-[24px] w-[2px] flex-1 ${i < step ? "bg-guest-ink" : "bg-guest-line"}`} />}
              </div>
              <div className="flex flex-1 items-start justify-between gap-3 pb-5">
                <div>
                  <p className={`text-[16px] ${now_ ? "font-semibold" : "font-medium"} ${i > step ? "text-guest-muted" : ""}`}>{name}</p>
                  {i <= step && <p className="mt-0.5 text-[13px] text-guest-muted">{text}</p>}
                </div>
                {i <= step && at && <time className="text-[13px] tabular-nums text-guest-muted">{clock(toMs(at), zone)}</time>}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mx-6 mt-5 flex justify-between gap-5 text-[14px]">
        <span className="text-guest-muted">{orderItems(order)}</span>
        <span className="flex-none text-right font-semibold tabular-nums">
          {eur(orderTotal(order))}
          <span className="block font-normal text-guest-muted">{t.collect[order.payment_method ?? ""]}</span>
        </span>
      </div>

      {others.length > 0 && (
        <section className="mx-5 mt-8">
          <Label>{t.otherOrders}</Label>
          {others.map((o) => (
            <Link key={o.id} to={`${home}/status?order=${o.id}`} className="flex min-h-[56px] items-center justify-between gap-4 border-b border-guest-line text-[15px]">
              <span className="min-w-0 truncate">{orderItems(o)}</span>
              <span className="flex-none tabular-nums text-guest-muted">
                {dayName(expectedMs(o, lead), now, lang, t, zone)} {clock(expectedMs(o, lead), zone)}
              </span>
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
