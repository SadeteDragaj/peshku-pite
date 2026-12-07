/* Menu: category tabs, dish cards (photo, price, allergens, live sold-out) and the order.
 * Landscape tablet: the order is a rail on the right. Phone / portrait: a bar at the bottom. */

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LineExtras } from "./LineExtras";
import { cartCount, cartTotal, eur, fromPrice, hasPrice, itemDesc, itemName, lineTotal } from "./pricing";
import { useTablet } from "./store";
import type { MenuItem } from "./types";
import { AllergenTags, DishPhoto, GuestHeader, Icon, PoweredBy, darkBtn, usePath, useGuestTexts, useT } from "./ui";
import { useAddFlow } from "./useAddFlow";

export default function MenuScreen() {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const menu = useTablet((s) => s.menu);
  const setPanel = useTablet((s) => s.setPanel);
  const texts = useGuestTexts();
  const { openItem, quickAdd, overlays } = useAddFlow();

  const categories = menu ?? [];
  const [catId, setCatId] = useState<string | null>(null);
  const current = categories.find((c) => c.id === catId) ?? categories[0];
  const hasAbout = !!(texts.about.sq || texts.about.en || texts.hours.sq || texts.hours.en || texts.address);

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 });
  }, [current?.id]);

  return (
    <div className="flex h-full flex-col bg-guest-bg">
      <GuestHeader />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {categories.length > 0 && (
            <nav className="scroll-thin flex flex-none gap-2 overflow-x-auto px-3 pb-1 pt-3 md:gap-2.5 md:px-5 md:pt-4" aria-label={t.menu}>
              {categories.map((c) => {
                const on = c.id === current?.id;
                return (
                  <button
                    key={c.id}
                    onClick={() => setCatId(c.id)}
                    aria-current={on}
                    className={`h-11 flex-none whitespace-nowrap rounded-full border px-5 text-base font-semibold md:h-[50px] md:px-6 md:text-[17px] ${
                      on ? "border-guest-ink bg-guest-ink text-white" : "border-guest-line bg-guest-card text-guest-ink"
                    }`}
                  >
                    {itemName(c, lang)}
                  </button>
                );
              })}
              {hasAbout && (
                <button
                  onClick={() => setPanel("about")}
                  className="flex h-11 flex-none items-center gap-2 whitespace-nowrap rounded-full px-4 text-base font-semibold text-guest-muted md:h-[50px]"
                >
                  <Icon.Info size={20} /> {t.about}
                </button>
              )}
            </nav>
          )}

          <main ref={scroller} className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-3 md:px-5">
            {!menu ? (
              <MenuSkeleton />
            ) : categories.length === 0 ? (
              <Empty title={t.menuEmptyTitle} body={t.menuEmptyBody} />
            ) : current && current.items.length === 0 ? (
              <Empty title={itemName(current, lang)} body={t.categoryEmpty} />
            ) : (
              <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3 md:gap-3.5">
                {current?.items.map((item) => (
                  <DishCard key={item.id} item={item} onOpen={() => openItem(item)} onAdd={() => quickAdd(item)} />
                ))}
              </div>
            )}
          </main>
          <CartBar />
        </div>
        <CartRail />
      </div>
      {overlays}
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex min-h-[40dvh] flex-col items-center justify-center gap-3 px-6 text-center">
      <Icon.Clock size={44} className="text-guest-faint" />
      <h2 className="font-display text-2xl font-bold">{title}</h2>
      <p className="max-w-md text-[17px] text-guest-muted">{body}</p>
    </div>
  );
}

function PriceLabel({ item, className = "" }: { item: MenuItem; className?: string }) {
  const t = useT();
  if (!hasPrice(item)) return <span className="whitespace-nowrap text-[15px] font-semibold text-guest-faint">{t.priceSoon}</span>;
  return (
    <span className={`whitespace-nowrap font-display font-bold ${item.available ? "" : "text-guest-faint"} ${className}`}>
      {item.sizes.length > 1 && new Set(item.sizes.map((s) => s.price)).size > 1 ? `${t.from} ` : ""}
      {eur(fromPrice(item))}
    </span>
  );
}

function DishCard({ item, onOpen, onAdd }: { item: MenuItem; onOpen: () => void; onAdd: () => void }) {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const desc = itemDesc(item, lang);
  const name = itemName(item, lang);
  const enabled = item.available && hasPrice(item);
  return (
    <article
      data-testid="dish-card"
      data-sold-out={!item.available || undefined}
      className={`flex flex-col overflow-hidden rounded-[20px] border border-guest-line ${item.available ? "bg-guest-card" : "bg-[#FAFAF8]"}`}
    >
      <button onClick={onOpen} className="flex flex-1 flex-col text-left" aria-label={name}>
        <div className="relative h-32 w-full flex-none md:h-[112px]">
          <DishPhoto item={item} dim={!item.available} className="h-full w-full" />
          <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
            {!item.available ? (
              <span className="rounded-full bg-[#5B5E62] px-3 py-1 text-sm font-bold text-white">{t.soldOut}</span>
            ) : (
              (item.is_popular || item.is_signature) && (
                <span className="rounded-full bg-guest-accent px-3 py-1 text-sm font-bold text-guest-accent-ink">
                  {item.is_signature ? t.signature : t.popular}
                </span>
              )
            )}
            {item.is_alcoholic && (
              <span className="rounded-full bg-guest-card px-2.5 py-1 text-sm font-bold">{t.adults}</span>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1 px-4 pt-3.5">
          <div className="flex items-start justify-between gap-3">
            <span className={`font-display text-lg font-bold leading-tight ${item.available ? "" : "text-guest-faint"}`}>{name}</span>
            <PriceLabel item={item} className="text-lg" />
          </div>
          {desc && <span className={`line-clamp-2 text-sm leading-snug ${item.available ? "text-guest-muted" : "text-guest-faint"}`}>{desc}</span>}
        </div>
      </button>
      <div className={`flex flex-1 items-end justify-between gap-2 px-4 pb-4 pt-3 ${item.available ? "" : "opacity-60"}`}>
        <AllergenTags codes={item.allergens} />
        {item.available && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onAdd();
            }}
            disabled={!enabled}
            aria-label={`${t.addToOrder}: ${name}`}
            className="ml-auto flex h-[52px] w-[52px] flex-none items-center justify-center rounded-2xl bg-guest-accent text-guest-accent-ink active:scale-95 disabled:bg-guest-chip disabled:text-guest-faint"
          >
            <Icon.Plus size={26} />
          </button>
        )}
      </div>
    </article>
  );
}

function MenuSkeleton() {
  return (
    <div className="grid animate-pulse grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3 md:gap-3.5" aria-hidden="true" data-testid="menu-skeleton">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex h-[260px] flex-col overflow-hidden rounded-[20px] bg-guest-card">
          <div className="h-32 bg-guest-chip md:h-[112px]" />
          <div className="flex flex-col gap-3 p-5">
            <div className="h-5 w-4/5 rounded-md bg-guest-chip" />
            <div className="h-4 w-3/5 rounded-md bg-guest-chip" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Earlier orders of this table: one tap to the tracker. */
function OrdersLink({ className = "" }: { className?: string }) {
  const t = useT();
  const orders = useTablet((s) => s.tab?.orders.length ?? 0);
  const queued = useTablet((s) => s.outbox.length);
  const path = usePath();
  if (!orders && !queued) return null;
  return (
    <Link to={path("status")} className={`flex items-center gap-2.5 rounded-2xl bg-guest-chip px-4 font-semibold ${className}`}>
      <Icon.Clock size={20} />
      <span className="flex-1">{t.status}</span>
      <Icon.Arrow size={18} />
    </Link>
  );
}

function CartRail() {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const cart = useTablet((s) => s.cart);
  const path = usePath();
  const count = cartCount(cart);

  return (
    <aside className="hidden w-[330px] flex-none flex-col border-l border-guest-line bg-guest-card lg:flex xl:w-[380px]" aria-label={t.yourOrder}>
      <div className="flex items-center justify-between px-5 pb-1 pt-5">
        <h2 className="font-display text-[23px] font-bold">{t.yourOrder}</h2>
        {count > 0 && <span className="rounded-full bg-guest-chip px-3 py-1 text-sm font-semibold">{t.items(count)}</span>}
      </div>
      <OrdersLink className="mx-5 mt-2 h-11 text-[15px]" />
      {cart.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <span className="font-display text-xl font-bold">{t.emptyTitle}</span>
          <span className="text-base leading-normal text-guest-muted">{t.emptyBody}</span>
        </div>
      ) : (
        <ul className="scroll-thin flex flex-1 flex-col overflow-y-auto px-5">
          {cart.map((l) => (
            <li key={l.uid} className="flex gap-3 border-b border-guest-line py-3.5 text-base">
              <span className="font-bold">{l.qty}×</span>
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="font-semibold leading-snug">
                  {itemName(l.item, lang)}
                  {l.size && ` · ${l.size}`}
                </span>
                <LineExtras line={l} />
              </span>
              <span className="whitespace-nowrap font-semibold">{eur(lineTotal(l))}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-3 border-t border-guest-line px-5 pb-4 pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-base text-guest-muted">{t.total}</span>
          <span className="font-display text-[28px] font-bold tracking-tight">{eur(cartTotal(cart))}</span>
        </div>
        {cart.length > 0 ? (
          <Link to={path("review")} className={`${darkBtn} h-16 text-lg`}>
            {t.viewOrder}
          </Link>
        ) : (
          <span className="flex h-16 items-center justify-center rounded-2xl bg-guest-chip text-lg font-bold text-guest-faint">
            {t.viewOrder}
          </span>
        )}
        <p className="text-center text-xs text-guest-muted">
          {t.payAtWaiter} · <PoweredBy className="text-xs" />
        </p>
      </div>
    </aside>
  );
}

/** Phones & portrait tablets: the order lives in a bar pinned to the bottom. */
function CartBar() {
  const t = useT();
  const cart = useTablet((s) => s.cart);
  const path = usePath();
  return (
    <div className="flex flex-none flex-col gap-2 border-t border-guest-line bg-guest-card px-3 pt-2.5 lg:hidden" style={{ paddingBottom: "max(10px, env(safe-area-inset-bottom))" }}>
      {cart.length > 0 ? (
        <Link to={path("review")} className={`${darkBtn} h-14 justify-between px-5 text-[17px]`}>
          <span className="flex items-center gap-2.5">
            <span className="flex h-8 min-w-8 items-center justify-center rounded-full bg-guest-accent px-2 text-sm text-guest-accent-ink">
              {cartCount(cart)}
            </span>
            {t.viewOrder}
          </span>
          <span className="font-display text-xl">{eur(cartTotal(cart))}</span>
        </Link>
      ) : (
        <OrdersLink className="h-12 text-base" />
      )}
      <PoweredBy className="text-center text-xs" />
    </div>
  );
}
