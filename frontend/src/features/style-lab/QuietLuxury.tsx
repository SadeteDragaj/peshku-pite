/* Direction A – Quiet Luxury: a printed fine-dining menu. Ivory paper, espresso ink, champagne
 * gold used sparingly; serif names, hairlines, small-caps prices, generous whitespace. */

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

export default function QuietLuxury({ menu, restaurantName, tokens: t, lang, onLang, cart }: DirectionProps) {
  const w = words(lang);
  const [catId, setCatId] = useState(menu[0]?.id);
  const cat = menu.find((c) => c.id === catId) ?? menu[0];
  const hero = featuredOf(cat);
  const sheet = useSheet<MenuItem>();
  const drawer = useSheet<true>();
  const fly = useFlyToCart();

  const add = (item: MenuItem, el: HTMLElement | null, size?: string, qty?: number) => {
    cart.add(item, size, qty);
    fly.fly(el, t.accent);
  };

  return (
    <div className="relative flex h-full w-full overflow-hidden" style={{ background: t.bg }}>
      {/* ---------------------------------------------------------------- left rail */}
      <aside className="flex w-[236px] shrink-0 flex-col px-9 pb-8 pt-10" style={{ borderRight: `1px solid ${t.line}` }}>
        {t.logo ? (
          <img src={t.logo} alt="" className="mb-4 h-14 w-14 rounded-full object-cover" />
        ) : (
          <span className="mb-4 block h-px w-8" style={{ background: t.accent }} />
        )}
        <p className="text-[30px] font-medium leading-[1.02] tracking-[-0.01em]" style={{ fontFamily: t.display }}>
          {restaurantName}
        </p>
        <p className="lx-label mt-3" style={{ color: t.muted }}>
          {w.table} 7
        </p>

        <nav className="lx-scroll mt-12 flex flex-1 flex-col overflow-y-auto" aria-label={w.menu}>
          {menu.map((c) => {
            const on = c.id === cat?.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatId(c.id)}
                className="group flex min-h-[52px] items-center gap-3 text-left transition-colors duration-500"
                style={{ color: on ? t.text : t.muted }}
              >
                <span
                  className="h-px transition-all duration-700"
                  style={{ width: on ? 22 : 0, background: t.accent, transitionTimingFunction: EASE }}
                />
                <span className="text-[21px] leading-tight" style={{ fontFamily: t.display, fontStyle: on ? "italic" : "normal" }}>
                  {catName(c, lang)}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="flex flex-col gap-4 pt-6" style={{ borderTop: `1px solid ${t.line}` }}>
          <button type="button" className="flex min-h-[44px] items-center gap-3 text-[15px]" style={{ color: t.text }}>
            <Thin.Bell /> {w.waiter}
          </button>
          <div className="flex gap-4 text-[13px]">
            {(["sq", "en"] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => onLang(l)}
                className="lx-label min-h-[36px]"
                style={{ color: lang === l ? t.text : t.muted, borderBottom: lang === l ? `1px solid ${t.accent}` : "1px solid transparent" }}
              >
                {l === "sq" ? "Shqip" : "English"}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* ---------------------------------------------------------------- the page */}
      <main key={cat?.id} className="lx-scroll relative flex-1 overflow-y-auto">
        {hero && (
          <button
            type="button"
            onClick={() => sheet.open(hero)}
            className="lx-enter relative block h-[360px] w-full text-left"
            aria-label={nameOf(hero, lang)}
          >
            <Photo item={hero} eager className="absolute inset-0" />
            <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, transparent 45%, ${t.bg} 100%)` }} />
          </button>
        )}
        <div className="relative -mt-20 px-16 pb-40">
          <p className="lx-label lx-enter" style={{ color: t.accent, animationDelay: "80ms" }}>
            {w.menu} · {String(menu.indexOf(cat!) + 1).padStart(2, "0")}
          </p>
          <h1
            className="lx-enter mt-2 text-[76px] font-light leading-[0.95] tracking-[-0.02em]"
            style={{ fontFamily: t.display, animationDelay: "140ms" }}
          >
            {cat && catName(cat, lang)}
          </h1>

          <ul className="mt-12 grid grid-cols-2 gap-x-16">
            {cat?.items.map((item, i) => {
              const ok = isOrderable(item);
              const badge = badgeOf(item, w);
              return (
                <li
                  key={item.id}
                  className="lx-enter flex gap-5 py-7"
                  style={{ borderTop: `1px solid ${t.line}`, animationDelay: `${200 + i * 60}ms` }}
                >
                  <button type="button" onClick={() => sheet.open(item)} className="flex flex-1 gap-5 text-left">
                    <Photo item={item} className="h-[92px] w-[92px] shrink-0" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      {badge && (
                        <span className="lx-label mb-1 !text-[10px]" style={{ color: t.accent }}>
                          {badge}
                        </span>
                      )}
                      <span className="text-[25px] font-medium leading-[1.1]" style={{ fontFamily: t.display }}>
                        {nameOf(item, lang)}
                      </span>
                      <span className="mt-1.5 line-clamp-2 text-[14px] leading-relaxed" style={{ color: t.muted }}>
                        {descOf(item, lang)}
                      </span>
                      <span className="lx-caps mt-2 text-[19px] font-semibold tabular-nums" style={{ color: ok ? t.text : t.muted }}>
                        {priceLabel(item, w)}
                      </span>
                    </span>
                  </button>
                  {ok && (
                    <button
                      type="button"
                      aria-label={`${w.add} ${nameOf(item, lang)}`}
                      onClick={(e) => (item.sizes.length > 1 ? sheet.open(item) : add(item, e.currentTarget))}
                      className="mt-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors duration-500 hover:bg-black/5"
                      style={{ border: `1px solid ${t.line}`, color: t.text }}
                    >
                      <Thin.Plus />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </main>

      {/* ---------------------------------------------------------------- order pill */}
      <button
        ref={(el) => (fly.target.current = el)}
        key={fly.bump}
        type="button"
        onClick={() => drawer.open(true)}
        className={`absolute bottom-8 right-8 flex h-16 items-center gap-4 rounded-full pl-6 pr-7 shadow-[0_18px_40px_-18px_rgba(43,33,28,.55)] ${fly.bump ? "lx-bump" : ""}`}
        style={{ background: t.action, color: t.actionInk }}
      >
        <Thin.Bag size={22} />
        <span className="lx-label !text-[12px]">{w.yourOrder}</span>
        <span className="h-5 w-px opacity-30" style={{ background: t.actionInk }} />
        <span className="text-[18px] tabular-nums">{cart.count ? money(cart.total) : "—"}</span>
      </button>

      {/* ---------------------------------------------------------------- item sheet */}
      {sheet.value && <ItemSheet item={sheet.value} closing={sheet.closing} onClose={sheet.close} onAdd={add} {...{ t, lang }} />}

      {/* ---------------------------------------------------------------- order drawer */}
      {drawer.value && (
        <>
          <div
            className="absolute inset-0 z-30"
            style={{ background: "rgba(43,33,28,.28)", animation: `${drawer.closing ? "lx-fade-out" : "lx-fade"} 420ms ${EASE} both` }}
            onClick={drawer.close}
          />
          <aside
            className="absolute bottom-0 right-0 top-0 z-40 flex w-[420px] flex-col px-10 pb-8 pt-10"
            style={{ background: t.surface, animation: `${drawer.closing ? "lx-out-right" : "lx-in-right"} 520ms ${EASE} both` }}
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="lx-label" style={{ color: t.accent }}>
                  {w.table} 7
                </p>
                <h2 className="mt-1 text-[44px] font-light leading-none" style={{ fontFamily: t.display }}>
                  {w.yourOrder}
                </h2>
              </div>
              <button type="button" onClick={drawer.close} aria-label={w.close} className="flex h-12 w-12 items-center justify-center">
                <Thin.Close />
              </button>
            </div>
            <ul className="lx-scroll mt-8 flex-1 overflow-y-auto">
              {cart.lines.length === 0 && (
                <li className="py-10 text-[17px] italic" style={{ color: t.muted, fontFamily: t.display }}>
                  {w.empty}
                </li>
              )}
              {cart.lines.map((l) => (
                <li key={l.key} className="flex items-center gap-4 py-5" style={{ borderTop: `1px solid ${t.line}` }}>
                  <span className="flex-1">
                    <span className="block text-[21px] leading-tight" style={{ fontFamily: t.display }}>
                      {nameOf(l.item, lang)}
                    </span>
                    {l.size && (
                      <span className="lx-label !text-[10px]" style={{ color: t.muted }}>
                        {l.size}
                      </span>
                    )}
                  </span>
                  <Stepper value={l.qty} onChange={(q) => cart.setQty(l.key, q)} t={t} />
                  <span className="lx-caps w-20 text-right text-[17px] tabular-nums">{money(unitOf(l.item, l.size) * l.qty)}</span>
                </li>
              ))}
            </ul>
            <div className="pt-6" style={{ borderTop: `1px solid ${t.line}` }}>
              <div className="flex items-baseline justify-between">
                <span className="lx-label" style={{ color: t.muted }}>
                  {w.total}
                </span>
                <span className="text-[34px] tabular-nums" style={{ fontFamily: t.display }}>
                  {money(cart.total)}
                </span>
              </div>
              <button
                type="button"
                disabled={!cart.count}
                className="mt-5 flex h-16 w-full items-center justify-center gap-3 rounded-full transition-opacity disabled:opacity-40"
                style={{ background: t.action, color: t.actionInk }}
              >
                <span className="lx-label !text-[12px]">{w.send}</span> <Thin.Arrow />
              </button>
              <p className="mt-3 text-center text-[12px]" style={{ color: t.muted }}>
                {w.preview}
              </p>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}

function Stepper({ value, onChange, t }: { value: number; onChange: (n: number) => void; t: DirectionProps["tokens"] }) {
  return (
    <span className="flex items-center rounded-full" style={{ border: `1px solid ${t.line}` }}>
      <button type="button" aria-label="−" onClick={() => onChange(value - 1)} className="flex h-11 w-11 items-center justify-center">
        <Thin.Minus size={16} />
      </button>
      <span className="w-6 text-center tabular-nums">{value}</span>
      <button type="button" aria-label="+" onClick={() => onChange(value + 1)} className="flex h-11 w-11 items-center justify-center">
        <Thin.Plus size={16} />
      </button>
    </span>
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
        style={{ background: "rgba(43,33,28,.32)", animation: `${closing ? "lx-fade-out" : "lx-fade"} 420ms ${EASE} both` }}
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-label={nameOf(item, lang)}
        className="absolute inset-x-10 bottom-0 z-40 flex h-[600px] overflow-hidden rounded-t-[6px]"
        style={{ background: t.surface, animation: `${closing ? "lx-down" : "lx-up"} 560ms ${EASE} both` }}
      >
        <Photo item={item} className="h-full w-[52%] shrink-0" />
        <div className="flex flex-1 flex-col px-12 pb-10 pt-12">
          <div className="flex items-start justify-between gap-6">
            <div>
              {badgeOf(item, w) && (
                <p className="lx-label mb-2" style={{ color: t.accent }}>
                  {badgeOf(item, w)}
                </p>
              )}
              <h2 className="text-[48px] font-light leading-[1] tracking-[-0.015em]" style={{ fontFamily: t.display }}>
                {nameOf(item, lang)}
              </h2>
            </div>
            <button type="button" onClick={onClose} aria-label={w.close} className="-mr-3 -mt-2 flex h-12 w-12 shrink-0 items-center justify-center">
              <Thin.Close />
            </button>
          </div>
          <span className="mt-5 block h-px w-10" style={{ background: t.accent }} />
          <p className="mt-5 text-[16px] leading-[1.7]" style={{ color: t.muted }}>
            {descOf(item, lang)}
          </p>

          {item.sizes.length > 1 && (
            <div className="mt-8">
              <p className="lx-label mb-3" style={{ color: t.muted }}>
                {w.size}
              </p>
              <div className="flex gap-3">
                {item.sizes.map((s) => (
                  <button
                    key={s.code}
                    type="button"
                    onClick={() => d.setSize(s.code)}
                    className="flex h-14 min-w-[110px] flex-col items-center justify-center rounded-full px-5 transition-colors duration-500"
                    style={{
                      border: `1px solid ${d.size === s.code ? t.text : t.line}`,
                      background: d.size === s.code ? t.text : "transparent",
                      color: d.size === s.code ? t.bg : t.text,
                    }}
                  >
                    <span className="lx-caps text-[15px]">
                      {s.code} · {money(s.price)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex-1" />
          {d.orderable ? (
            <div className="flex items-center gap-5">
              <Stepper value={d.qty} onChange={(q) => d.setQty(Math.max(1, q))} t={t} />
              <button
                type="button"
                onClick={(e) => {
                  onAdd(item, e.currentTarget, d.size, d.qty);
                  onClose();
                }}
                className="flex h-16 flex-1 items-center justify-between rounded-full px-8"
                style={{ background: t.action, color: t.actionInk }}
              >
                <span className="lx-label !text-[12px]">{w.addToOrder}</span>
                <span className="text-[20px] tabular-nums">{money(d.total)}</span>
              </button>
            </div>
          ) : (
            <p className="lx-caps text-[18px]" style={{ color: t.muted }}>
              {w.soon}
            </p>
          )}
        </div>
      </section>
    </>
  );
}
