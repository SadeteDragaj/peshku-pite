/* The order before it is sent: dishes, when, for how many, and how it is paid. */

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../../lib/api";
import { toMs } from "../../lib/time";
import { useTenant } from "../../lib/tenantConfig";
import { cartTotal, eur, isOrderable, lineTotal } from "../tablet/pricing";
import type { CartLine } from "../tablet/types";
import { MAX_GUESTS, useHotel } from "./store";
import { clock, dayName, deliverySlots, hourOf, isServed } from "./time";
import type { HotelPayment } from "./types";
import { BottomBar, Dot, PageTop, Photo, Stepper, Title, panel, primaryBtn, useDishText, useHome, useNow, useT, useZone } from "./ui";

const PAYMENTS: HotelPayment[] = ["room", "card", "door"];
const ERRORS: Record<string, "paused" | "errTooSoon" | "errAfterCheckout" | "errNotServed"> = {
  ordering_paused: "paused",
  delivery_too_soon: "errTooSoon",
  delivery_after_checkout: "errAfterCheckout",
  not_served_then: "errNotServed",
};

export default function CartScreen() {
  const t = useT();
  const home = useHome();
  const zone = useZone();
  const now = useNow();
  const navigate = useNavigate();
  const dish = useDishText();
  const { settings } = useTenant();
  const lang = useHotel((s) => s.lang);
  const stay = useHotel((s) => s.stay)!;
  const room = useHotel((s) => s.room);
  const cart = useHotel((s) => s.cart);
  const menu = useHotel((s) => s.menu);
  const loadMenu = useHotel((s) => s.loadMenu);
  const guests = useHotel((s) => s.guests);
  const setGuests = useHotel((s) => s.setGuests);
  const deliverAt = useHotel((s) => s.deliverAt);
  const setDeliverAt = useHotel((s) => s.setDeliverAt);
  const payment = useHotel((s) => s.payment);
  const setPayment = useHotel((s) => s.setPayment);
  const sendOrder = useHotel((s) => s.sendOrder);

  const [wantsLater, setLater] = useState(deliverAt !== null);
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const times = useRef<HTMLDivElement>(null);

  // Breakfast, the night menu…: only times when every dish in the order is served
  const sections = (menu ?? []).filter((c) => c.items.some((i) => cart.some((l) => l.item.id === i.id)));
  const closed = sections.filter((c) => !isServed(c, now, zone));
  const allDays = deliverySlots(now, stay.delivery_lead_min, toMs(stay.checkout_at), zone);
  const daysFor = (served: typeof sections) =>
    allDays.map((d) => ({ ...d, slots: d.slots.filter((ms) => served.every((c) => isServed(c, ms, zone))) })).filter((d) => d.slots.length);
  const days = daysFor(sections);
  const later = wantsLater || closed.length > 0;
  const never = !closed.length || days.length ? "" : sections.every((c) => daysFor([c]).length || isServed(c, now, zone)) ? t.orderApart : t.noServedTime;
  const shownDay = days.find((d) => d.day === day) ?? days.find((d) => deliverAt !== null && d.slots.includes(deliverAt)) ?? days[0];
  // A time that has become too close (the guest took a while) has to be chosen again
  const timeOk = !later || (deliverAt !== null && days.some((d) => d.slots.includes(deliverAt)));
  const gone = cart.filter((l) => !isOrderable(l.item));
  const paused = !!room?.ordering_paused || settings.ordering_paused;

  // A whole day starts at midnight: show it from the morning on
  useEffect(() => {
    const grid = times.current;
    const first = grid?.querySelector<HTMLElement>("[aria-checked=true], [data-morning]");
    if (grid && first) grid.scrollTop = first.offsetTop - grid.offsetTop;
  }, [later, shownDay?.day]);

  if (!cart.length && !busy) {
    return (
      <>
        <PageTop to={`${home}/menu`}>{t.deliveringTo(stay.room_number)}</PageTop>
        <div className="px-5 pt-6">
          <Title>{t.cartEmpty}</Title>
          <p className="mb-6 mt-3 text-[16px] text-guest-muted">{t.cartEmptyBody}</p>
          <Link to={`${home}/menu`} className={primaryBtn}>
            {t.orderNow}
          </Link>
        </div>
      </>
    );
  }

  const place = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await sendOrder();
      navigate(result.queued ? `${home}/status` : `${home}/status?order=${result.order.id}`, { replace: true });
    } catch (e) {
      const detail = e instanceof ApiError ? e.detail : "";
      if (detail === "delivery_too_soon" || detail === "delivery_after_checkout" || detail === "delivery_too_late") setDeliverAt(null);
      if (detail === "not_served_then") {
        setDeliverAt(null);
        void loadMenu(); // the hours may have just changed
      }
      setError(ERRORS[detail] ? t[ERRORS[detail]] : t.errSend);
      setBusy(false);
    }
  };

  const problem = gone.length ? t.gone(gone.map((l) => dish.name(l.item)).join(", ")) : paused ? t.paused : never || error;
  const slot = "flex h-11 items-center justify-center rounded-[10px] border text-[14px] tabular-nums";
  return (
    <div className="pb-[150px]">
      <PageTop to={`${home}/menu`}>{t.deliveringTo(stay.room_number)}</PageTop>
      <Title className="px-5 text-[40px]">{t.yourOrder}</Title>

      <ul className={`${panel} mx-5 mt-4 px-4`}>
        {cart.map((l) => (
          <Line key={l.uid} line={l} />
        ))}
      </ul>

      <h2 className="mx-5 mb-2.5 mt-8 text-[16px] font-semibold">{t.when}</h2>
      <div role="radiogroup" aria-label={t.when} className="mx-5 flex flex-col gap-2.5">
        <Pick
          on={!later}
          title={t.asap}
          sub={closed.length ? closed.map((c) => `${dish.name(c)}: ${t.served(c.available_from!, c.available_to!)}`).join(" · ") : t.asapSub(stay.delivery_lead_min)}
          disabled={closed.length > 0}
          onPick={() => {
            setLater(false);
            setDeliverAt(null);
          }}
        />
        <Pick on={later} title={t.later} sub={days.length ? t.laterSub : t.laterNone} disabled={!days.length} onPick={() => setLater(true)} />
      </div>
      {later && shownDay && (
        <div className={`${panel} mx-5 mt-2.5 p-3.5`}>
          <div role="radiogroup" aria-label={t.later} className="scroll-none -mx-3.5 flex gap-2 overflow-x-auto px-3.5">
            {days.map((d) => (
              <button
                key={d.day}
                type="button"
                role="radio"
                aria-checked={d.day === shownDay.day}
                onClick={() => {
                  setDay(d.day);
                  if (d.day !== shownDay.day) setDeliverAt(null);
                }}
                className={`${slot} flex-none px-4 ${d.day === shownDay.day ? "border-guest-ink bg-guest-ink font-semibold text-guest-bg" : "border-guest-line"}`}
              >
                {dayName(d.slots[0], now, lang, t, zone)}
              </button>
            ))}
          </div>
          <div ref={times} role="radiogroup" aria-label={t.chooseTime} className="scroll-thin relative mt-3 grid max-h-[204px] grid-cols-4 gap-2 overflow-y-auto">
            {shownDay.slots.map((ms) => (
              <button
                key={ms}
                type="button"
                role="radio"
                aria-checked={ms === deliverAt}
                data-morning={hourOf(ms, zone) >= 7 || undefined}
                onClick={() => {
                  setDeliverAt(ms);
                  setError("");
                }}
                className={`${slot} ${ms === deliverAt ? "border-guest-accent bg-guest-accent font-semibold text-guest-accent-ink" : "border-guest-line"}`}
              >
                {clock(ms, zone)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={`${panel} mx-5 mt-6 flex items-center justify-between gap-3 py-2.5 pl-4 pr-2.5`}>
        <div>
          <p className="text-[15px] font-semibold">{t.cutlery}</p>
          <p className="text-[13px] text-guest-muted">{t.cutlerySub}</p>
        </div>
        <Stepper value={guests} max={MAX_GUESTS} label={t.cutlery} onChange={setGuests} />
      </div>

      <h2 className="mx-5 mb-2.5 mt-8 text-[16px] font-semibold">{t.payment}</h2>
      <div role="radiogroup" aria-label={t.payment} className="mx-5 flex flex-col gap-2.5">
        {PAYMENTS.map((p) => (
          <Pick key={p} on={payment === p} title={t.pay[p][0]} sub={t.pay[p][1]} onPick={() => setPayment(p)} />
        ))}
      </div>

      <BottomBar className="border-t border-guest-line bg-guest-card px-4 py-3.5">
        {problem && (
          <p role="alert" className="mb-3 text-[14px] leading-snug text-guest-error">
            {problem}
          </p>
        )}
        <button type="button" disabled={busy || !timeOk || paused || gone.length > 0} onClick={() => void place()} className={`${primaryBtn} w-full !justify-between`}>
          <span>{busy ? t.placing : timeOk || never ? t.placeOrder : t.chooseTime}</span>
          <span className="tabular-nums">{eur(cartTotal(cart))}</span>
        </button>
      </BottomBar>
    </div>
  );
}

function Line({ line }: { line: CartLine }) {
  const t = useT();
  const home = useHome();
  const dish = useDishText();
  const setQty = useHotel((s) => s.setQty);
  const { item } = line;
  const chosen = [
    line.size,
    ...(item.option_groups ?? []).flatMap((g) => g.options).filter((o) => line.optionIds?.includes(o.id)).map(dish.name),
    ...item.addons.filter((a) => line.addonIds.includes(a.id)).map(dish.name),
  ].filter(Boolean);
  return (
    <li className="border-b border-guest-line py-4 last:border-b-0">
      <div className="flex gap-3">
        <Photo url={item.image_url} sizes="56px" className="h-14 w-14 flex-none rounded-[12px]" />
        <div className="min-w-0 flex-1">
          <p className={`text-[15px] font-semibold ${isOrderable(item) ? "" : "line-through opacity-60"}`}>{dish.name(item)}</p>
          {chosen.length > 0 && <p className="mt-0.5 text-[13px] text-guest-muted">{chosen.join(" · ")}</p>}
          {line.note && <p className="mt-0.5 text-[13px] italic text-guest-muted">{line.note}</p>}
        </div>
        <p className="text-[15px] font-semibold tabular-nums">{eur(lineTotal(line))}</p>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3">
        <div className="flex gap-5 text-[14px]">
          {isOrderable(item) && (
            <Link to={`${home}/dish/${item.id}?line=${line.uid}`} className="flex min-h-[44px] items-center underline decoration-guest-line underline-offset-4">
              {t.edit}
            </Link>
          )}
          <button type="button" onClick={() => setQty(line.uid, 0)} className="min-h-[44px] text-guest-muted underline decoration-guest-line underline-offset-4">
            {t.remove}
          </button>
        </div>
        <Stepper value={line.qty} label={dish.name(item)} onChange={(n) => setQty(line.uid, n)} />
      </div>
    </li>
  );
}

function Pick({ on, title, sub, disabled = false, onPick }: { on: boolean; title: string; sub: string; disabled?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onPick}
      className={`flex w-full items-center justify-between gap-4 rounded-g-sm border bg-guest-card px-4 py-3.5 text-left disabled:opacity-50 ${on ? "border-guest-accent shadow-[inset_0_0_0_1px_var(--g-accent)]" : "border-guest-line"}`}
    >
      <span>
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="mt-0.5 block text-[13px] text-guest-muted">{sub}</span>
      </span>
      <Dot on={on} />
    </button>
  );
}
