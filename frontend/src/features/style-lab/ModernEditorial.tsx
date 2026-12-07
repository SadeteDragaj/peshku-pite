/* Direction C – Modern Editorial: a Mediterranean food magazine. Stone and sand, a deep olive
 * accent, an asymmetric hero, oversized serif category names, 24px cards and pill buttons. */

import { useState } from "react";
import {
  EASE,
  Photo,
  Thin,
  badgeOf,
  catName,
  descOf,
  featuredOf,
  money,
  nameOf,
  priceLabel,
  unitOf,
  useDraft,
  useFlyToCart,
  useSheet,
  words,
  type DirectionProps,
} from "./shared";
import type { MenuItem } from "../tablet/types";
import { isOrderable } from "../tablet/pricing";

const SHADOW = "0 1px 2px rgba(38,41,31,.04), 0 14px 34px -18px rgba(38,41,31,.28)";

export default function ModernEditorial({ menu, restaurantName, tokens: t, lang, onLang, cart }: DirectionProps) {
  const w = words(lang);
  const [catId, setCatId] = useState(menu[0]?.id);
  const cat = menu.find((c) => c.id === catId) ?? menu[0];
  const hero = featuredOf(cat);
  const rest = (cat?.items ?? []).filter((i) => i.id !== hero?.id);
  const sheet = useSheet<MenuItem>();
  const drawer = useSheet<true>();
  const fly = useFlyToCart();

  const add = (item: MenuItem, el: HTMLElement | null, size?: string, qty?: number) => {
    cart.add(item, size, qty);
    fly.fly(el, t.action);
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden" style={{ background: t.bg }}>
      {/* ---------------------------------------------------------------- masthead */}
      <header className="flex shrink-0 items-center gap-5 px-10 pb-4 pt-7">
        {t.logo && <img src={t.logo} alt="" className="h-11 w-11 rounded-full object-cover" />}
        <span className="text-[26px] font-semibold tracking-[-0.02em]" style={{ fontFamily: t.display }}>
          {restaurantName}
        </span>
        <span className="lx-label" style={{ color: t.muted }}>
          {w.table} 7
        </span>
        <span className="flex-1" />
        <span className="flex rounded-full p-1" style={{ background: t.surface, boxShadow: SHADOW }}>
          {(["sq", "en"] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => onLang(l)}
              className="h-10 rounded-full px-4 text-[13px] font-semibold transition-colors duration-500"
              style={{ background: lang === l ? t.action : "transparent", color: lang === l ? t.actionInk : t.muted }}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </span>
        <button type="button" className="flex h-12 items-center gap-2 rounded-full px-5 text-[14px] font-semibold" style={{ background: t.surface, boxShadow: SHADOW }}>
          <Thin.Bell size={18} /> {w.waiter}
        </button>
        <button
          ref={(el) => (fly.target.current = el)}
          key={fly.bump}
          type="button"
          onClick={() => drawer.open(true)}
          className={`flex h-12 items-center gap-3 rounded-full pl-5 pr-2 text-[14px] font-semibold ${fly.bump ? "lx-bump" : ""}`}
          style={{ background: t.action, color: t.actionInk }}
        >
          <Thin.Bag size={18} /> {cart.count ? money(cart.total) : w.order}
          <span className="flex h-8 min-w-[32px] items-center justify-center rounded-full px-2 tabular-nums" style={{ background: t.accent, color: t.accentInk }}>
            {cart.count}
          </span>
        </button>
      </header>

      <nav className="lx-scroll flex shrink-0 gap-2 overflow-x-auto px-10 pb-5" aria-label={w.menu}>
        {menu.map((c) => {
          const on = c.id === cat?.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setCatId(c.id)}
              className="h-12 shrink-0 rounded-full px-6 text-[15px] font-semibold transition-all duration-500"
              style={{
                background: on ? t.text : "transparent",
                color: on ? t.bg : t.text,
                border: `1px solid ${on ? t.text : t.line}`,
                transitionTimingFunction: EASE,
              }}
            >
              {catName(c, lang)}
            </button>
          );
        })}
      </nav>

      <main key={cat?.id} className="lx-scroll flex-1 overflow-y-auto px-10 pb-12">
        {/* ---------------------------------------------------------------- asymmetric hero */}
        {hero && (
          <section className="grid grid-cols-[1.45fr_1fr] gap-8">
            <button type="button" onClick={() => sheet.open(hero)} className="lx-enter relative h-[430px] overflow-hidden rounded-[28px]" style={{ boxShadow: SHADOW }}>
              <Photo item={hero} eager className="absolute inset-0" />
              {badgeOf(hero, w) && (
                <span className="lx-label absolute left-5 top-5 rounded-full px-4 py-2 !text-[10px] backdrop-blur-md" style={{ background: "rgba(248,245,240,.82)", color: t.text }}>
                  {badgeOf(hero, w)}
                </span>
              )}
            </button>
            <div className="flex flex-col justify-end pb-2">
              <p className="lx-label lx-enter" style={{ color: t.muted, animationDelay: "80ms" }}>
                {String(menu.indexOf(cat!) + 1).padStart(2, "0")} / {String(menu.length).padStart(2, "0")}
              </p>
              <h1
                className="lx-enter mt-2 text-[84px] font-medium italic leading-[0.9] tracking-[-0.035em]"
                style={{ fontFamily: t.display, animationDelay: "130ms" }}
              >
                {cat && catName(cat, lang)}
              </h1>
              <div className="lx-enter mt-8" style={{ animationDelay: "200ms" }}>
                <p className="text-[26px] font-medium leading-tight tracking-[-0.01em]" style={{ fontFamily: t.display }}>
                  {nameOf(hero, lang)}
                </p>
                <p className="mt-2 line-clamp-2 text-[15px] leading-relaxed" style={{ color: t.muted }}>
                  {descOf(hero, lang)}
                </p>
                <div className="mt-5 flex items-center gap-4">
                  <span className="text-[24px] font-semibold tabular-nums">{priceLabel(hero, w)}</span>
                  {isOrderable(hero) && (
                    <button
                      type="button"
                      onClick={(e) => (hero.sizes.length > 1 ? sheet.open(hero) : add(hero, e.currentTarget))}
                      className="flex h-12 items-center gap-2 rounded-full px-6 text-[14px] font-semibold"
                      style={{ background: t.action, color: t.actionInk }}
                    >
                      <Thin.Plus size={18} /> {w.add}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ---------------------------------------------------------------- cards */}
        <ul className="mt-9 grid grid-cols-3 gap-6">
          {rest.map((item, i) => (
            <li
              key={item.id}
              className="lx-enter flex flex-col overflow-hidden rounded-[24px]"
              style={{ background: t.surface, boxShadow: SHADOW, animationDelay: `${220 + i * 60}ms` }}
            >
              <button type="button" onClick={() => sheet.open(item)} className="group flex flex-1 flex-col text-left">
                <span className="block p-2.5 pb-0">
                  <Photo item={item} className="aspect-[4/3] w-full rounded-[18px]" imgClass="transition-transform duration-[1200ms] group-hover:scale-[1.04]" />
                </span>
                <span className="flex flex-1 flex-col px-5 pt-4">
                  {badgeOf(item, w) && (
                    <span className="lx-label mb-1 !text-[10px]" style={{ color: t.action }}>
                      {badgeOf(item, w)}
                    </span>
                  )}
                  <span className="text-[22px] font-medium leading-[1.15] tracking-[-0.01em]" style={{ fontFamily: t.display }}>
                    {nameOf(item, lang)}
                  </span>
                  <span className="mt-1.5 line-clamp-2 text-[13.5px] leading-relaxed" style={{ color: t.muted }}>
                    {descOf(item, lang)}
                  </span>
                </span>
              </button>
              <div className="flex items-center justify-between px-5 pb-4 pt-3">
                <span className="text-[19px] font-semibold tabular-nums" style={{ color: isOrderable(item) ? t.text : t.muted }}>
                  {priceLabel(item, w)}
                </span>
                {isOrderable(item) && (
                  <button
                    type="button"
                    aria-label={`${w.add} ${nameOf(item, lang)}`}
                    onClick={(e) => (item.sizes.length > 1 ? sheet.open(item) : add(item, e.currentTarget))}
                    className="flex h-12 w-12 items-center justify-center rounded-full transition-transform duration-300 active:scale-90"
                    style={{ background: t.action, color: t.actionInk }}
                  >
                    <Thin.Plus />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </main>

      {sheet.value && <ItemSheet item={sheet.value} closing={sheet.closing} onClose={sheet.close} onAdd={add} t={t} lang={lang} />}

      {/* ---------------------------------------------------------------- order drawer */}
      {drawer.value && (
        <>
          <div
            className="absolute inset-0 z-30"
            style={{ background: "rgba(38,41,31,.25)", animation: `${drawer.closing ? "lx-fade-out" : "lx-fade"} 420ms ${EASE} both` }}
            onClick={drawer.close}
          />
          <aside
            className="absolute bottom-3 right-3 top-3 z-40 flex w-[410px] flex-col rounded-[28px] p-7"
            style={{ background: t.surface, boxShadow: SHADOW, animation: `${drawer.closing ? "lx-out-right" : "lx-in-right"} 520ms ${EASE} both` }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[36px] font-medium italic tracking-[-0.02em]" style={{ fontFamily: t.display }}>
                {w.yourOrder}
              </h2>
              <button type="button" onClick={drawer.close} aria-label={w.close} className="flex h-12 w-12 items-center justify-center rounded-full" style={{ background: t.bg }}>
                <Thin.Close />
              </button>
            </div>
            <ul className="lx-scroll mt-5 flex flex-1 flex-col gap-3 overflow-y-auto">
              {cart.lines.length === 0 && (
                <li className="pt-6 text-[16px]" style={{ color: t.muted }}>
                  {w.empty}
                </li>
              )}
              {cart.lines.map((l) => (
                <li key={l.key} className="flex items-center gap-3 rounded-[20px] p-2.5" style={{ background: t.bg }}>
                  <Photo item={l.item} className="h-16 w-16 shrink-0 rounded-[14px]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] font-medium" style={{ fontFamily: t.display }}>
                      {nameOf(l.item, lang)}
                    </span>
                    <span className="text-[14px] tabular-nums" style={{ color: t.muted }}>
                      {money(unitOf(l.item, l.size) * l.qty)} {l.size && `· ${l.size}`}
                    </span>
                  </span>
                  <span className="flex items-center rounded-full" style={{ background: t.surface }}>
                    <button type="button" aria-label="−" onClick={() => cart.setQty(l.key, l.qty - 1)} className="flex h-11 w-10 items-center justify-center">
                      <Thin.Minus size={16} />
                    </button>
                    <span className="w-5 text-center font-semibold tabular-nums">{l.qty}</span>
                    <button type="button" aria-label="+" onClick={() => cart.setQty(l.key, l.qty + 1)} className="flex h-11 w-10 items-center justify-center">
                      <Thin.Plus size={16} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-baseline justify-between">
              <span className="lx-label" style={{ color: t.muted }}>
                {w.total}
              </span>
              <span className="text-[30px] font-semibold tabular-nums">{money(cart.total)}</span>
            </div>
            <button
              type="button"
              disabled={!cart.count}
              className="mt-4 flex h-16 items-center justify-center gap-3 rounded-full text-[16px] font-semibold disabled:opacity-40"
              style={{ background: t.action, color: t.actionInk }}
            >
              {w.send} <Thin.Arrow />
            </button>
            <p className="mt-3 text-center text-[12px]" style={{ color: t.muted }}>
              {w.preview}
            </p>
          </aside>
        </>
      )}
    </div>
  );
}

function ItemSheet({
  item,
  closing,
  onClose,
  onAdd,
  t,
  lang,
}: {
  item: MenuItem;
  closing: boolean;
  onClose: () => void;
  onAdd: (item: MenuItem, el: HTMLElement | null, size?: string, qty?: number) => void;
  t: DirectionProps["tokens"];
  lang: DirectionProps["lang"];
}) {
  const w = words(lang);
  const d = useDraft(item);
  return (
    <>
      <div
        className="absolute inset-0 z-30"
        style={{ background: "rgba(38,41,31,.3)", animation: `${closing ? "lx-fade-out" : "lx-fade"} 420ms ${EASE} both` }}
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-label={nameOf(item, lang)}
        className="absolute inset-x-6 bottom-6 z-40 grid h-[560px] grid-cols-[1.1fr_1fr] gap-2 rounded-[32px] p-3"
        style={{ background: t.surface, boxShadow: "0 40px 90px -30px rgba(38,41,31,.5)", animation: `${closing ? "lx-down" : "lx-up"} 560ms ${EASE} both` }}
      >
        <Photo item={item} className="h-full rounded-[24px]" />
        <div className="flex flex-col px-8 pb-5 pt-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              {badgeOf(item, w) && (
                <span className="lx-label mb-3 inline-block rounded-full px-3 py-1.5 !text-[10px]" style={{ background: t.bg, color: t.action }}>
                  {badgeOf(item, w)}
                </span>
              )}
              <h2 className="text-[46px] font-medium leading-[0.98] tracking-[-0.03em]" style={{ fontFamily: t.display }}>
                {nameOf(item, lang)}
              </h2>
            </div>
            <button type="button" onClick={onClose} aria-label={w.close} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full" style={{ background: t.bg }}>
              <Thin.Close />
            </button>
          </div>
          <p className="mt-5 text-[16px] leading-[1.7]" style={{ color: t.muted }}>
            {descOf(item, lang)}
          </p>
          {item.sizes.length > 1 && (
            <div className="mt-6 flex rounded-full p-1" style={{ background: t.bg }}>
              {item.sizes.map((s) => {
                const on = d.size === s.code;
                return (
                  <button
                    key={s.code}
                    type="button"
                    onClick={() => d.setSize(s.code)}
                    className="h-12 flex-1 rounded-full text-[15px] font-semibold transition-all duration-500"
                    style={{ background: on ? t.surface : "transparent", boxShadow: on ? SHADOW : "none", color: on ? t.text : t.muted }}
                  >
                    {s.code} · {money(s.price)}
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex-1" />
          {d.orderable ? (
            <div className="flex items-center gap-3">
              <span className="flex items-center rounded-full" style={{ background: t.bg }}>
                <button type="button" aria-label="−" onClick={() => d.setQty(Math.max(1, d.qty - 1))} className="flex h-16 w-14 items-center justify-center">
                  <Thin.Minus />
                </button>
                <span className="w-6 text-center text-[18px] font-semibold tabular-nums">{d.qty}</span>
                <button type="button" aria-label="+" onClick={() => d.setQty(d.qty + 1)} className="flex h-16 w-14 items-center justify-center">
                  <Thin.Plus />
                </button>
              </span>
              <button
                type="button"
                onClick={(e) => {
                  onAdd(item, e.currentTarget, d.size, d.qty);
                  onClose();
                }}
                className="flex h-16 flex-1 items-center justify-between rounded-full px-7 text-[16px] font-semibold"
                style={{ background: t.action, color: t.actionInk }}
              >
                <span>{w.addToOrder}</span>
                <span className="tabular-nums">{money(d.total)}</span>
              </button>
            </div>
          ) : (
            <p className="text-[16px] font-semibold" style={{ color: t.muted }}>
              {w.soon}
            </p>
          )}
        </div>
      </section>
    </>
  );
}
