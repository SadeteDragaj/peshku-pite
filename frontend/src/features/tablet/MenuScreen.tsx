/* Menu – "Modern Editorial": pill category tabs, an asymmetric hero for the category's featured
 * dish under an oversized serif category name, rounded dish cards, and the order as a pill that
 * opens a side panel (landscape tablet) or a bar at the bottom (phone / portrait). Adding a dish
 * sends a small disc flying into the order, which then gives a soft bump. */

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LineExtras } from "./LineExtras";
import { cartCount, cartTotal, eur, fromPrice, hasPrice, isOrderable, itemDesc, itemName, lineTotal } from "./pricing";
import { useTablet } from "./store";
import type { Category, MenuItem } from "./types";
import {
  AllergenTags,
  BillButton,
  CallWaiterButton,
  CloseButton,
  DishPhoto,
  GuestHeader,
  Icon,
  LangToggle,
  PoweredBy,
  darkBtn,
  primaryBtn,
  usePath,
  useGuestTexts,
  useT,
} from "./ui";
import { useAddFlow } from "./useAddFlow";
import { useFlyToCart } from "./flyToCart";

/** The dish a category leads with: orderable with a photo – signature, then popular, then first. */
export function featuredOf(c: Category | undefined): MenuItem | undefined {
  const best = (c?.items ?? []).filter((i) => i.image_url && isOrderable(i));
  return best.find((i) => i.is_signature) ?? best.find((i) => i.is_popular) ?? best[0];
}

export default function MenuScreen() {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const menu = useTablet((s) => s.menu);
  const cart = useTablet((s) => s.cart);
  const setPanel = useTablet((s) => s.setPanel);
  const texts = useGuestTexts();
  const { openItem, quickAdd, overlays } = useAddFlow();
  const [drawer, setDrawer] = useState(false);

  const categories = menu ?? [];
  const [catId, setCatId] = useState<string | null>(null);
  const current = categories.find((c) => c.id === catId) ?? categories[0];
  const index = current ? categories.indexOf(current) : 0;
  const hero = current && current.items.length > 1 ? featuredOf(current) : undefined;
  const rest = (current?.items ?? []).filter((i) => i.id !== hero?.id);
  const hasAbout = !!(texts.about.sq || texts.about.en || texts.hours.sq || texts.hours.en || texts.address);

  const fly = useFlyToCart(cartCount(cart));

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 });
  }, [current?.id]);

  return (
    <div className="flex h-full flex-col bg-guest-bg">
      <GuestHeader
        right={
          <>
            <CallWaiterButton compact className="h-11 w-11 md:hidden" />
            <BillButton compact className="h-11 w-11 md:hidden" />
            <CallWaiterButton className="hidden h-12 px-5 text-[15px] md:flex" />
            <BillButton className="hidden h-12 px-5 text-[15px] md:flex" />
            <LangToggle />
            <button
              ref={fly.targets[0] as React.RefObject<HTMLButtonElement>}
              key={`pill-${fly.bump}`}
              onClick={() => setDrawer(true)}
              aria-label={t.yourOrder}
              className={`${primaryBtn} hidden h-12 pl-5 pr-1.5 text-[15px] lg:flex ${fly.bump ? "animate-bump" : ""}`}
            >
              <Icon.Receipt size={18} />
              {cart.length ? eur(cartTotal(cart)) : t.orderShort}
              <span className="flex h-9 min-w-9 items-center justify-center rounded-full bg-guest-accent px-2 text-sm font-bold tabular-nums text-guest-accent-ink">
                {cartCount(cart)}
              </span>
            </button>
          </>
        }
      />

      {categories.length > 0 && (
        <nav className="scroll-none flex flex-none gap-2 overflow-x-auto px-4 pb-4 md:px-10 md:pb-5" aria-label={t.menu}>
          {categories.map((c) => {
            const on = c.id === current?.id;
            return (
              <button
                key={c.id}
                onClick={() => setCatId(c.id)}
                aria-current={on}
                className={`h-11 flex-none whitespace-nowrap rounded-full border px-5 text-[15px] font-semibold transition-colors duration-500 ease-silk md:h-12 md:px-6 md:text-base ${
                  on ? "border-guest-ink bg-guest-ink text-guest-card" : "border-guest-line text-guest-ink"
                }`}
              >
                {itemName(c, lang)}
              </button>
            );
          })}
          {hasAbout && (
            <button
              onClick={() => setPanel("about")}
              className="flex h-11 flex-none items-center gap-2 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold text-guest-muted md:h-12"
            >
              <Icon.Info size={19} /> {t.about}
            </button>
          )}
        </nav>
      )}

      <main ref={scroller} key={current?.id} className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 pb-8 md:px-10 md:pb-12">
        {!menu ? (
          <MenuSkeleton />
        ) : categories.length === 0 ? (
          <Empty title={t.menuEmptyTitle} body={t.menuEmptyBody} />
        ) : current && current.items.length === 0 ? (
          <Empty title={itemName(current, lang)} body={t.categoryEmpty} />
        ) : (
          <>
            {hero ? (
              <Hero item={hero} category={current!} index={index} count={categories.length} onOpen={() => openItem(hero)} onAdd={() => quickAdd(hero)} />
            ) : (
              current && (
                <h1 className="animate-enter pb-6 pt-2 font-display text-[40px] font-medium italic leading-[0.95] tracking-[-0.03em] md:text-[60px]">
                  {itemName(current, lang)}
                </h1>
              )
            )}
            <div className={`grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 md:grid-cols-3 md:gap-6 ${hero ? "mt-7 md:mt-9" : ""}`}>
              {rest.map((item, i) => (
                <DishCard key={item.id} item={item} delay={160 + i * 50} onOpen={() => openItem(item)} onAdd={() => quickAdd(item)} />
              ))}
            </div>
          </>
        )}
      </main>
      <CartBar target={fly.targets[1] as React.RefObject<HTMLAnchorElement>} bump={fly.bump} />
      {drawer && <OrderDrawer onClose={() => setDrawer(false)} />}
      {overlays}
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex min-h-[40dvh] flex-col items-center justify-center gap-3 px-6 text-center">
      <Icon.Clock size={40} className="text-guest-faint" />
      <h2 className="font-display text-3xl font-medium italic tracking-[-0.02em]">{title}</h2>
      <p className="max-w-md text-[17px] text-guest-muted">{body}</p>
    </div>
  );
}

function PriceLabel({ item, className = "" }: { item: MenuItem; className?: string }) {
  const t = useT();
  if (!hasPrice(item)) return <span className="whitespace-nowrap text-[15px] font-semibold text-guest-faint">{t.priceSoon}</span>;
  return (
    <span className={`whitespace-nowrap font-semibold tabular-nums ${item.available ? "" : "text-guest-faint"} ${className}`}>
      {item.sizes.length > 1 && new Set(item.sizes.map((s) => s.price)).size > 1 ? `${t.from} ` : ""}
      {eur(fromPrice(item))}
    </span>
  );
}

function Badges({ item }: { item: MenuItem }) {
  const t = useT();
  const pill = "label-caps rounded-full bg-guest-card/85 px-3 py-1.5 !text-[10px] text-guest-ink backdrop-blur-md";
  return (
    <>
      {!item.available ? (
        <span className="label-caps rounded-full bg-guest-ink/80 px-3 py-1.5 !text-[10px] text-guest-card backdrop-blur-md">{t.soldOut}</span>
      ) : (
        (item.is_popular || item.is_signature) && <span className={pill}>{item.is_signature ? t.signature : t.popular}</span>
      )}
      {item.is_alcoholic && <span className={pill}>{t.adults}</span>}
    </>
  );
}

/** The category's featured dish: a big photo, and beside it the category name set large. */
function Hero({
  item,
  category,
  index,
  count,
  onOpen,
  onAdd,
}: {
  item: MenuItem;
  category: Category;
  index: number;
  count: number;
  onOpen: () => void;
  onAdd: () => void;
}) {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const name = itemName(item, lang);
  const desc = itemDesc(item, lang);
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <article data-testid="dish-card" className="grid gap-5 md:grid-cols-[1.45fr_1fr] md:gap-8">
      <button
        onClick={onOpen}
        aria-label={name}
        className="relative h-[240px] animate-enter overflow-hidden rounded-[28px] shadow-soft min-[480px]:h-[300px] md:h-[380px] lg:h-[430px]"
      >
        <DishPhoto item={item} eager className="absolute inset-0" imgClass="transition-transform duration-[1400ms] ease-silk hover:scale-[1.03]" />
        <span className="absolute left-4 top-4 flex flex-wrap gap-1.5 md:left-5 md:top-5">
          <Badges item={item} />
        </span>
      </button>
      <div className="flex flex-col justify-end md:pb-2">
        <p className="label-caps animate-enter text-guest-muted" style={{ animationDelay: "80ms" }}>
          {two(index + 1)} / {two(count)}
        </p>
        <h1
          className="mt-2 animate-enter break-words font-display text-[44px] font-medium italic leading-[0.92] tracking-[-0.035em] md:text-[60px] lg:text-[80px]"
          style={{ animationDelay: "130ms" }}
        >
          {itemName(category, lang)}
        </h1>
        <div className="mt-5 animate-enter md:mt-8" style={{ animationDelay: "200ms" }}>
          <button onClick={onOpen} className="text-left">
            <span className="block font-display text-[22px] font-medium leading-tight tracking-[-0.01em] md:text-[26px]">{name}</span>
            {desc && <span className="mt-2 line-clamp-2 block text-[15px] leading-relaxed text-guest-muted">{desc}</span>}
          </button>
          <div className="mt-3">
            <AllergenTags codes={item.allergens} />
          </div>
          <div className="mt-5 flex items-center gap-4">
            <PriceLabel item={item} className="text-[24px]" />
            <button onClick={onAdd} aria-label={`${t.addToOrder}: ${name}`} className={`${primaryBtn} h-12 px-6 text-[15px]`}>
              <Icon.Plus size={18} /> {t.addToOrder}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function DishCard({ item, delay, onOpen, onAdd }: { item: MenuItem; delay: number; onOpen: () => void; onAdd: () => void }) {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const desc = itemDesc(item, lang);
  const name = itemName(item, lang);
  return (
    <article
      data-testid="dish-card"
      data-sold-out={!item.available || undefined}
      style={{ animationDelay: `${delay}ms` }}
      className={`flex animate-enter flex-col overflow-hidden rounded-card shadow-soft ${item.available ? "bg-guest-card" : "bg-guest-card/60"}`}
    >
      <button onClick={onOpen} className="group flex flex-1 flex-col text-left" aria-label={name}>
        <span className="relative block p-2.5 pb-0">
          <DishPhoto
            item={item}
            dim={!item.available}
            className="aspect-[4/3] w-full rounded-[18px]"
            imgClass="transition-transform duration-[1200ms] ease-silk group-hover:scale-[1.04]"
          />
          <span className="absolute left-5 top-5 flex flex-wrap gap-1.5">
            <Badges item={item} />
          </span>
        </span>
        <span className="flex flex-col gap-1.5 px-5 pt-4">
          <span className={`font-display text-[21px] font-medium leading-[1.15] tracking-[-0.01em] ${item.available ? "" : "text-guest-faint"}`}>{name}</span>
          {desc && <span className={`line-clamp-2 text-[14px] leading-relaxed ${item.available ? "text-guest-muted" : "text-guest-faint"}`}>{desc}</span>}
        </span>
      </button>
      <div className={`flex flex-col gap-3 px-5 pb-4 pt-3 ${item.available ? "" : "opacity-60"}`}>
        <AllergenTags codes={item.allergens} />
        <div className="flex min-h-12 items-center justify-between gap-2">
          <PriceLabel item={item} className="text-[19px]" />
          {item.available && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onAdd();
              }}
              disabled={!isOrderable(item)}
              aria-label={`${t.addToOrder}: ${name}`}
              className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-guest-action text-guest-action-ink transition-transform duration-300 ease-silk active:scale-90 disabled:bg-guest-chip disabled:text-guest-faint"
            >
              <Icon.Plus size={24} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function MenuSkeleton() {
  return (
    <div className="grid animate-pulse grid-cols-1 gap-4 min-[480px]:grid-cols-2 md:grid-cols-3 md:gap-6" aria-hidden="true" data-testid="menu-skeleton">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex h-[300px] flex-col overflow-hidden rounded-card bg-guest-card p-2.5">
          <div className="aspect-[4/3] rounded-[18px] bg-guest-chip" />
          <div className="flex flex-col gap-3 p-3">
            <div className="h-5 w-4/5 rounded-full bg-guest-chip" />
            <div className="h-4 w-3/5 rounded-full bg-guest-chip" />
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
    <Link to={path("status")} className={`flex items-center gap-2.5 rounded-full bg-guest-bg px-5 font-semibold ${className}`}>
      <Icon.Clock size={19} />
      <span className="flex-1">{t.status}</span>
      <Icon.Arrow size={18} />
    </Link>
  );
}

/** Landscape tablet: the order slides in from the right. */
function OrderDrawer({ onClose }: { onClose: () => void }) {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const cart = useTablet((s) => s.cart);
  const path = usePath();
  const count = cartCount(cart);
  return (
    <div className="fixed inset-0 z-30">
      <div className="absolute inset-0 animate-pip-fade bg-[rgba(38,41,31,.25)]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-label={t.yourOrder}
        className="absolute bottom-3 right-3 top-3 flex w-[400px] max-w-[calc(100vw-24px)] animate-slide-in flex-col rounded-[28px] bg-guest-card p-6 shadow-lift"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[34px] font-medium italic leading-none tracking-[-0.02em]">{t.yourOrder}</h2>
            {count > 0 && <p className="label-caps mt-2 text-guest-muted">{t.items(count)}</p>}
          </div>
          <CloseButton onClick={onClose} className="!bg-guest-bg !shadow-none" />
        </div>
        <OrdersLink className="mt-5 h-12 text-[15px]" />
        {cart.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
            <span className="font-display text-[22px] font-medium">{t.emptyTitle}</span>
            <span className="text-[15px] leading-normal text-guest-muted">{t.emptyBody}</span>
          </div>
        ) : (
          <ul className="scroll-thin mt-4 flex flex-1 flex-col gap-2.5 overflow-y-auto">
            {cart.map((l) => (
              <li key={l.uid} className="flex items-start gap-3 rounded-[20px] bg-guest-bg p-2.5">
                <DishPhoto item={l.item} className="h-14 w-14 flex-none rounded-[14px]" sizes="56px" />
                <span className="flex min-w-0 flex-1 flex-col gap-1 pt-1">
                  <span className="font-semibold leading-snug">
                    <span className="tabular-nums text-guest-muted">{l.qty}× </span>
                    {itemName(l.item, lang)}
                    {l.size && ` · ${l.size}`}
                  </span>
                  <LineExtras line={l} />
                </span>
                <span className="whitespace-nowrap pt-1 font-semibold tabular-nums">{eur(lineTotal(l))}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <span className="label-caps text-guest-muted">{t.total}</span>
            <span className="text-[30px] font-semibold tabular-nums tracking-tight">{eur(cartTotal(cart))}</span>
          </div>
          {cart.length > 0 ? (
            <Link to={path("review")} className={`${primaryBtn} h-16 text-[17px]`}>
              {t.viewOrder} <Icon.Arrow size={20} />
            </Link>
          ) : (
            <span className="flex h-16 items-center justify-center rounded-full bg-guest-chip text-[17px] font-semibold text-guest-faint">{t.viewOrder}</span>
          )}
          <p className="text-center text-xs text-guest-muted">
            {t.payAtWaiter} · <PoweredBy className="text-xs" />
          </p>
        </div>
      </aside>
    </div>
  );
}

/** Phones & portrait tablets: the order lives in a floating pill at the bottom. */
function CartBar({ target, bump }: { target: React.RefObject<HTMLAnchorElement>; bump: number }) {
  const t = useT();
  const cart = useTablet((s) => s.cart);
  const path = usePath();
  return (
    <div className="flex flex-none flex-col gap-2 px-4 pt-2 lg:hidden" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
      {cart.length > 0 ? (
        <Link
          ref={target}
          key={`bar-${bump}`}
          to={path("review")}
          className={`${darkBtn} h-16 justify-between pl-2.5 pr-6 text-[17px] shadow-lift ${bump ? "animate-bump" : ""}`}
        >
          <span className="flex items-center gap-3">
            <span className="flex h-11 min-w-11 items-center justify-center rounded-full bg-guest-accent px-2 text-[15px] font-bold tabular-nums text-guest-accent-ink">
              {cartCount(cart)}
            </span>
            {t.viewOrder}
          </span>
          <span className="text-[19px] tabular-nums">{eur(cartTotal(cart))}</span>
        </Link>
      ) : (
        <OrdersLink className="h-12 bg-guest-card text-[15px] shadow-soft" />
      )}
      <PoweredBy className="text-center text-xs" />
    </div>
  );
}
