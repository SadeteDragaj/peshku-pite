/* Direction B – Dark Elegance: cinematic. Near-black with fine grain, photographs that glow,
 * a serif display face, a copper accent and blurred-glass panels for the order and the dish. */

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

const GLASS = "rgba(28,26,24,.62)";
/** Studio photos shot on light backdrops: darken toward the edges so the dish glows out of the night. */
const vignette = (bg: string, at = "50% 50%") => `radial-gradient(ellipse 70% 70% at ${at}, transparent 35%, ${bg}b3 75%, ${bg} 100%)`;

export default function DarkElegance({ menu, restaurantName, tokens: t, lang, onLang, cart }: DirectionProps) {
  const w = words(lang);
  const [catId, setCatId] = useState(menu[0]?.id);
  const cat = menu.find((c) => c.id === catId) ?? menu[0];
  const hero = featuredOf(cat);
  const rest = (cat?.items ?? []).filter((i) => i.id !== hero?.id);
  const sheet = useSheet<MenuItem>();
  const fly = useFlyToCart();

  const add = (item: MenuItem, el: HTMLElement | null, size?: string, qty?: number) => {
    cart.add(item, size, qty);
    fly.fly(el, t.accent);
  };

  return (
    <div className="lx-grain relative flex h-full w-full overflow-hidden" style={{ background: t.bg }}>
      <main key={cat?.id} className="lx-scroll relative flex-1 overflow-y-auto">
        {/* ---------------------------------------------------------------- cinematic hero */}
        <section className="relative h-[470px]">
          {hero && <Photo item={hero} eager dark className="absolute inset-y-0 right-0 w-[64%]" imgClass="brightness-[.92] saturate-[1.08]" />}
          {hero && <div className="absolute inset-y-0 right-0 w-[64%]" style={{ background: vignette(t.bg, "55% 50%") }} />}
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(90deg, ${t.bg} 0%, ${t.bg}cc 28%, transparent 62%), linear-gradient(180deg, ${t.bg}aa 0%, transparent 26%, transparent 60%, ${t.bg} 100%)`,
            }}
          />
          <header className="absolute inset-x-0 top-0 flex items-center gap-4 px-12 pt-9">
            {t.logo && <img src={t.logo} alt="" className="h-11 w-11 rounded-full object-cover" />}
            <span className="text-[26px] font-medium tracking-[0.01em]" style={{ fontFamily: t.display }}>
              {restaurantName}
            </span>
            <span className="flex-1" />
            <span className="lx-label" style={{ color: t.muted }}>
              {w.table} 7
            </span>
            <span className="h-4 w-px" style={{ background: t.line }} />
            {(["sq", "en"] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => onLang(l)}
                className="lx-label min-h-[40px]"
                style={{ color: lang === l ? t.text : t.muted }}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </header>
          {hero && (
            <div className="lx-enter absolute bottom-16 left-12 max-w-[440px]">
              <p className="lx-label" style={{ color: t.accent }}>
                {cat && catName(cat, lang)} · {badgeOf(hero, w) || w.menu}
              </p>
              <h1 className="mt-3 text-[64px] font-light leading-[0.98] tracking-[-0.015em]" style={{ fontFamily: t.display }}>
                {nameOf(hero, lang)}
              </h1>
              <p className="mt-4 line-clamp-2 text-[15px] leading-relaxed" style={{ color: t.muted }}>
                {descOf(hero, lang)}
              </p>
              <div className="mt-6 flex items-center gap-6">
                <span className="text-[26px] tabular-nums" style={{ color: t.accent, fontFamily: t.display }}>
                  {priceLabel(hero, w)}
                </span>
                <button
                  type="button"
                  onClick={() => sheet.open(hero)}
                  className="lx-label flex h-12 items-center gap-3 rounded-full px-6 backdrop-blur-md transition-colors duration-500 hover:bg-white/10"
                  style={{ border: `1px solid ${t.line}`, background: "rgba(255,255,255,.04)" }}
                >
                  {w.discover} <Thin.Arrow size={16} />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* ---------------------------------------------------------------- categories */}
        <nav
          className="lx-scroll sticky top-0 z-10 flex gap-9 overflow-x-auto px-12 py-5 backdrop-blur-xl"
          style={{ background: `${t.bg}d9`, borderBottom: `1px solid ${t.line}` }}
          aria-label={w.menu}
        >
          {menu.map((c) => {
            const on = c.id === cat?.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatId(c.id)}
                className="lx-label relative min-h-[40px] shrink-0 !text-[12px] transition-colors duration-500"
                style={{ color: on ? t.text : t.muted }}
              >
                {catName(c, lang)}
                <span
                  className="absolute -bottom-[21px] left-0 h-px transition-all duration-700"
                  style={{ width: on ? "100%" : 0, background: t.accent, transitionTimingFunction: EASE }}
                />
              </button>
            );
          })}
        </nav>

        {/* ---------------------------------------------------------------- dishes */}
        <ul className="grid grid-cols-3 gap-x-7 gap-y-12 px-12 pb-16 pt-10">
          {rest.map((item, i) => (
            <li key={item.id} className="lx-enter" style={{ animationDelay: `${120 + i * 70}ms` }}>
              <button type="button" onClick={() => sheet.open(item)} className="group block w-full text-left">
                <span className="relative block">
                  <span
                    className="absolute inset-4 rounded-[18px] opacity-60 blur-2xl transition-opacity duration-700 group-hover:opacity-90"
                    aria-hidden="true"
                    style={{ background: `radial-gradient(closest-side, ${t.accent}55, transparent)` }}
                  />
                  <Photo item={item} dark className="relative aspect-[4/5] w-full rounded-[14px]" imgClass="transition-transform duration-[1200ms] group-hover:scale-[1.04]" />
                  <span className="absolute inset-0 rounded-[14px]" aria-hidden="true" style={{ background: vignette(t.bg) }} />
                </span>
                {badgeOf(item, w) && (
                  <span className="lx-label mt-4 block !text-[10px]" style={{ color: t.accent }}>
                    {badgeOf(item, w)}
                  </span>
                )}
                <span className={`block text-[25px] leading-[1.1] ${badgeOf(item, w) ? "mt-1" : "mt-4"}`} style={{ fontFamily: t.display }}>
                  {nameOf(item, lang)}
                </span>
              </button>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-[20px] tabular-nums" style={{ color: isOrderable(item) ? t.accent : t.muted }}>
                  {priceLabel(item, w)}
                </span>
                {isOrderable(item) && (
                  <button
                    type="button"
                    aria-label={`${w.add} ${nameOf(item, lang)}`}
                    onClick={(e) => (item.sizes.length > 1 ? sheet.open(item) : add(item, e.currentTarget))}
                    className="flex h-12 w-12 items-center justify-center rounded-full transition-colors duration-500 hover:bg-white/10"
                    style={{ border: `1px solid ${t.line}` }}
                  >
                    <Thin.Plus />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </main>

      {/* ---------------------------------------------------------------- glass order panel */}
      <aside
        className="relative z-20 flex w-[330px] shrink-0 flex-col px-8 pb-8 pt-9 backdrop-blur-2xl"
        style={{ background: GLASS, borderLeft: `1px solid ${t.line}` }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[34px] font-light" style={{ fontFamily: t.display }}>
            {w.yourOrder}
          </h2>
          <span
            ref={(el) => (fly.target.current = el)}
            key={fly.bump}
            className={`flex h-11 min-w-[44px] items-center justify-center rounded-full px-3 tabular-nums ${fly.bump ? "lx-bump" : ""}`}
            style={{ background: cart.count ? t.accent : "rgba(255,255,255,.06)", color: cart.count ? t.accentInk : t.muted }}
          >
            {cart.count}
          </span>
        </div>
        <ul className="lx-scroll mt-6 flex-1 overflow-y-auto">
          {cart.lines.length === 0 && (
            <li className="pt-8 text-[18px] italic leading-relaxed" style={{ color: t.muted, fontFamily: t.display }}>
              {w.empty}
            </li>
          )}
          {cart.lines.map((l) => (
            <li key={l.key} className="lx-enter flex gap-3 py-4" style={{ borderTop: `1px solid ${t.line}` }}>
              <Photo item={l.item} dark className="h-14 w-14 shrink-0 rounded-[10px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[18px]" style={{ fontFamily: t.display }}>
                  {nameOf(l.item, lang)}
                </span>
                <span className="mt-1 flex items-center gap-3 text-[14px]" style={{ color: t.muted }}>
                  <button type="button" aria-label="−" className="flex h-8 w-8 items-center justify-center rounded-full" style={{ border: `1px solid ${t.line}` }} onClick={() => cart.setQty(l.key, l.qty - 1)}>
                    <Thin.Minus size={14} />
                  </button>
                  <span className="tabular-nums" style={{ color: t.text }}>
                    {l.qty}
                  </span>
                  <button type="button" aria-label="+" className="flex h-8 w-8 items-center justify-center rounded-full" style={{ border: `1px solid ${t.line}` }} onClick={() => cart.setQty(l.key, l.qty + 1)}>
                    <Thin.Plus size={14} />
                  </button>
                  {l.size && <span className="lx-label !text-[10px]">{l.size}</span>}
                </span>
              </span>
              <span className="tabular-nums">{money(unitOf(l.item, l.size) * l.qty)}</span>
            </li>
          ))}
        </ul>
        <div className="pt-5" style={{ borderTop: `1px solid ${t.line}` }}>
          <div className="flex items-baseline justify-between">
            <span className="lx-label" style={{ color: t.muted }}>
              {w.total}
            </span>
            <span className="text-[32px] tabular-nums" style={{ fontFamily: t.display }}>
              {money(cart.total)}
            </span>
          </div>
          <button
            type="button"
            disabled={!cart.count}
            className="mt-4 flex h-16 w-full items-center justify-center gap-3 rounded-full transition-[opacity,box-shadow] duration-500 disabled:opacity-30"
            style={{ background: t.action, color: t.actionInk, boxShadow: cart.count ? `0 12px 40px -12px ${t.accent}` : "none" }}
          >
            <span className="lx-label !text-[12px]">{w.send}</span> <Thin.Arrow />
          </button>
          <div className="mt-4 flex justify-between text-[13px]" style={{ color: t.muted }}>
            <button type="button" className="flex min-h-[40px] items-center gap-2">
              <Thin.Bell size={18} /> {w.waiter}
            </button>
            <span className="self-center">{w.preview}</span>
          </div>
        </div>
      </aside>

      {/* ---------------------------------------------------------------- glass item sheet */}
      {sheet.value && <ItemSheet item={sheet.value} closing={sheet.closing} onClose={sheet.close} onAdd={add} t={t} lang={lang} />}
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
        className="absolute inset-0 z-30 backdrop-blur-sm"
        style={{ background: "rgba(0,0,0,.55)", animation: `${closing ? "lx-fade-out" : "lx-fade"} 480ms ${EASE} both` }}
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-label={nameOf(item, lang)}
        className="absolute inset-x-[90px] bottom-10 top-10 z-40 flex overflow-hidden rounded-[22px] backdrop-blur-2xl"
        style={{
          background: GLASS,
          border: `1px solid ${t.line}`,
          boxShadow: "0 40px 120px -30px rgba(0,0,0,.9)",
          animation: `${closing ? "lx-sink" : "lx-rise"} 600ms ${EASE} both`,
        }}
      >
        <div className="relative w-[54%] shrink-0">
          <Photo item={item} dark className="absolute inset-0" />
          <div className="absolute inset-0" style={{ background: "linear-gradient(90deg, transparent 60%, rgba(28,26,24,.9))" }} />
        </div>
        <div className="flex flex-1 flex-col px-10 pb-9 pt-10">
          <div className="flex justify-end">
            <button type="button" onClick={onClose} aria-label={w.close} className="-mr-3 -mt-3 flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10">
              <Thin.Close />
            </button>
          </div>
          {badgeOf(item, w) && (
            <p className="lx-label" style={{ color: t.accent }}>
              {badgeOf(item, w)}
            </p>
          )}
          <h2 className="mt-2 text-[46px] font-light leading-[1] tracking-[-0.015em]" style={{ fontFamily: t.display }}>
            {nameOf(item, lang)}
          </h2>
          <p className="mt-5 text-[15px] leading-[1.75]" style={{ color: t.muted }}>
            {descOf(item, lang)}
          </p>
          {item.sizes.length > 1 && (
            <div className="mt-7 flex gap-3">
              {item.sizes.map((s) => {
                const on = d.size === s.code;
                return (
                  <button
                    key={s.code}
                    type="button"
                    onClick={() => d.setSize(s.code)}
                    className="flex h-14 flex-1 items-center justify-between rounded-[14px] px-5 transition-colors duration-500"
                    style={{ border: `1px solid ${on ? t.accent : t.line}`, background: on ? `${t.accent}1f` : "transparent" }}
                  >
                    <span className="lx-label">{s.code}</span>
                    <span className="tabular-nums" style={{ color: on ? t.accent : t.text }}>
                      {money(s.price)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex-1" />
          {d.orderable ? (
            <div className="flex items-center gap-4">
              <span className="flex items-center rounded-full" style={{ border: `1px solid ${t.line}` }}>
                <button type="button" aria-label="−" onClick={() => d.setQty(Math.max(1, d.qty - 1))} className="flex h-14 w-12 items-center justify-center">
                  <Thin.Minus size={16} />
                </button>
                <span className="w-6 text-center text-[18px] tabular-nums">{d.qty}</span>
                <button type="button" aria-label="+" onClick={() => d.setQty(d.qty + 1)} className="flex h-14 w-12 items-center justify-center">
                  <Thin.Plus size={16} />
                </button>
              </span>
              <button
                type="button"
                onClick={(e) => {
                  onAdd(item, e.currentTarget, d.size, d.qty);
                  onClose();
                }}
                className="flex h-14 flex-1 items-center justify-between rounded-full px-7"
                style={{ background: t.action, color: t.actionInk, boxShadow: `0 14px 40px -14px ${t.accent}` }}
              >
                <span className="lx-label !text-[12px]">{w.addToOrder}</span>
                <span className="text-[19px] tabular-nums">{money(d.total)}</span>
              </button>
            </div>
          ) : (
            <p className="lx-label" style={{ color: t.muted }}>
              {w.soon}
            </p>
          )}
        </div>
      </section>
    </>
  );
}
