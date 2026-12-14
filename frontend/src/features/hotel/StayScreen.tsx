/* My stay: the room, every order of this stay, and what goes on the room's bill. */

import { Link } from "react-router-dom";
import { toMs } from "../../lib/time";
import { eur, round2 } from "../tablet/pricing";
import { useHotel } from "./store";
import { clock, dayName, expectedMs, isScheduled, shortDate, stepOf } from "./time";
import { orderTotal, useOrderItems } from "./TrackingScreen";
import { Brand, Label, LangSwitch, TabBar, Title, panel, textBtn, useHome, useNow, useT, useZone } from "./ui";

export default function StayScreen() {
  const t = useT();
  const home = useHome();
  const zone = useZone();
  const now = useNow();
  const lang = useHotel((s) => s.lang);
  const stay = useHotel((s) => s.stay)!;
  const tab = useHotel((s) => s.tab);
  const orderItems = useOrderItems();
  const signOut = useHotel((s) => s.signOut);
  const checkout = toMs(stay.checkout_at);
  const orders = [...(tab?.orders ?? [])].reverse();
  const atDoor = tab ? round2(tab.total - tab.due) : 0;
  const tile = "rounded-[12px] bg-guest-bg/10 px-3.5 py-3";

  return (
    <div className="pb-[190px]">
      <header className="flex items-center justify-between gap-4 px-5 py-4">
        <Brand />
        <LangSwitch />
      </header>
      <Title className="px-5 pt-3 text-[40px]">{t.myStay}</Title>

      <section className="mx-5 mt-5 rounded-g-md bg-guest-ink p-5 text-guest-bg">
        <p className="font-display text-[34px] font-medium leading-none">
          {t.room} {stay.room_number}
        </p>
        <dl className="mt-5 grid grid-cols-2 gap-2.5 text-[15px] font-semibold">
          <div className={tile}>
            <dt className="text-[13px] font-normal opacity-75">{t.guest}</dt>
            <dd className="mt-0.5 break-words">{stay.guest_last_name}</dd>
          </div>
          <div className={tile}>
            <dt className="text-[13px] font-normal opacity-75">{t.checkout}</dt>
            <dd className="mt-0.5">
              {shortDate(checkout, lang, zone)}, {clock(checkout, zone)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="mx-5 mt-8">
        <Label>{t.orders}</Label>
        {orders.length ? (
          <div className={`${panel} mt-3 px-4`}>
            {orders.map((o) => {
              const expected = o.status === "served" && o.served_at ? toMs(o.served_at) : expectedMs(o, stay.delivery_lead_min);
              return (
                <Link key={o.id} to={`${home}/status?order=${o.id}`} className="flex items-center justify-between gap-4 border-b border-guest-line py-4 last:border-b-0">
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold leading-snug">{orderItems(o)}</span>
                    <span className="mt-1 block text-[13px] text-guest-muted">
                      {dayName(expected, now, lang, t, zone)} {clock(expected, zone)} · {isScheduled(o, now) ? t.scheduledStep[0] : t.steps[stepOf(o)][0]}
                    </span>
                  </span>
                  <span className="flex-none text-[15px] tabular-nums">{eur(orderTotal(o))}</span>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 text-[15px] text-guest-muted">{tab ? t.noOrders : t.loading}</p>
        )}
      </section>

      {tab && orders.length > 0 && (
        <section className="mx-5 mt-8">
          <Label>{t.roomCharges}</Label>
          <dl className={`${panel} mt-3 flex flex-col gap-2.5 p-4 text-[15px] tabular-nums`}>
            <Row name={t.ordersTotal} value={eur(tab.total)} />
            {atDoor > 0 && <Row name={t.paidAtDoor} value={`− ${eur(atDoor)}`} />}
            <div className="flex justify-between gap-4 border-t border-guest-line pt-3 font-semibold">
              <dt>{t.toSettle}</dt>
              <dd>{eur(tab.due)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-[13px] leading-relaxed text-guest-muted">{t.chargesNote}</p>
        </section>
      )}

      <div className="mt-8 text-center">
        <button type="button" onClick={signOut} className={textBtn}>
          {t.signOut}
        </button>
      </div>
      <TabBar />
    </div>
  );
}

const Row = ({ name, value }: { name: string; value: string }) => (
  <div className="flex justify-between gap-4">
    <dt className="text-guest-muted">{name}</dt>
    <dd>{value}</dd>
  </div>
);
