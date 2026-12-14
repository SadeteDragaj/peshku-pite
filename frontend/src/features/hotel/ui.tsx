/* Shared pieces of the hotel guest app. Colours, corners and fonts are the hotel's own (guest-*
 * classes, set by TenantProvider inside `.kiosk`); nothing about a hotel is written here. */

import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { useFeature, useTenant } from "../../lib/tenantConfig";
import { cartCount, cartTotal, eur, itemDesc, itemName } from "../tablet/pricing";
import type { Category, MenuItem } from "../tablet/types";
import { Icon, photoSrcSet } from "../tablet/ui";
import { LANG_NAME, LANGS, STRINGS, type Strings } from "./i18n";
import { useHotel } from "./store";
import { isServed } from "./time";

export const useT = (): Strings => STRINGS[useHotel((s) => s.lang)];
/** "/grand-hotel/t/412" */
export const useHome = () => useHotel((s) => `/${s.slug}/t/${s.number}`);
export const useZone = () => useTenant().config?.time_zone;

/** The current time, ticking (every 15 s is enough for a clock without seconds). */
export function useNow(everyMs = 15_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Dish names in the guest's language (the menu is in Albanian and English). */
export function useDishText() {
  const english = useFeature("english_menu");
  const lang = useHotel((s) => s.lang) === "sq" || !english ? "sq" : "en";
  return {
    name: (x: { name: string; name_en: string }) => itemName(x, lang),
    desc: (x: MenuItem) => itemDesc(x, lang),
  };
}

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-guest-accent";
export const primaryBtn = `flex min-h-[54px] items-center justify-center gap-3 rounded-g-sm bg-guest-accent px-5 text-[15px] font-semibold text-guest-accent-ink transition-transform duration-300 ease-silk active:scale-[0.985] disabled:opacity-50 ${focus}`;
export const quietBtn = `flex min-h-[52px] items-center justify-center gap-2 rounded-g-sm border border-guest-ink/80 px-5 text-[15px] font-semibold text-guest-ink transition-transform duration-300 ease-silk active:scale-[0.985] disabled:opacity-50 ${focus}`;
export const textBtn = `min-h-[44px] text-[14px] text-guest-muted underline decoration-guest-line underline-offset-4 ${focus}`;
export const panel = "rounded-g-md border border-guest-line bg-guest-card";
export const roundBtn = `flex h-11 w-11 flex-none items-center justify-center rounded-full border border-guest-line bg-guest-card text-guest-ink ${focus}`;

export function Label({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`label-caps !font-semibold !tracking-[0.16em] text-guest-muted ${className}`}>{children}</p>;
}

export function Title({ children, className = "text-[40px]" }: { children: ReactNode; className?: string }) {
  return <h1 className={`font-display font-medium leading-[1.05] tracking-[-0.01em] [text-wrap:balance] ${className}`}>{children}</h1>;
}

/** The hotel's logo, or its name in quiet capitals until it has one. */
export function Brand() {
  const { config } = useTenant();
  if (!config) return <span />;
  if (config.logo_url) return <img src={config.logo_url} alt={config.name} className="h-9 max-w-[180px] object-contain object-left" draggable={false} />;
  return <span className="min-w-0 truncate text-[12px] font-semibold uppercase tracking-[0.18em]">{config.name}</span>;
}

export function LangSwitch({ onDark = false }: { onDark?: boolean }) {
  const t = useT();
  const lang = useHotel((s) => s.lang);
  const setLang = useHotel((s) => s.setLang);
  return (
    <div role="group" aria-label={t.language} className={`flex flex-none rounded-pill p-[3px] ${onDark ? "bg-guest-bg/15" : "bg-guest-chip"}`}>
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={l === lang}
          aria-label={LANG_NAME[l]}
          onClick={() => setLang(l)}
          className={`h-9 min-w-[40px] rounded-pill px-2.5 text-[12px] uppercase ${focus} ${
            l === lang ? (onDark ? "bg-guest-bg font-semibold text-guest-ink" : "bg-guest-ink font-semibold text-guest-bg") : "font-medium"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** A photo that fades in; just its tinted space while loading, and nothing at all if it fails. */
export function Photo({ url, className = "", sizes = "100vw", eager = false }: { url: string; className?: string; sizes?: string; eager?: boolean }) {
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  useEffect(() => setState("loading"), [url]);
  if (!url || state === "error") return null;
  const srcSet = photoSrcSet(url);
  return (
    <div className={`overflow-hidden bg-guest-chip ${className}`}>
      <img
        src={url}
        srcSet={srcSet}
        sizes={srcSet ? sizes : undefined}
        alt=""
        loading={eager ? "eager" : "lazy"}
        draggable={false}
        onLoad={() => setState("ok")}
        onError={() => setState("error")}
        className={`h-full w-full object-cover transition-opacity duration-700 ease-silk ${state === "ok" ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}

/** "Served 06:30–11:00", and that it can be scheduled when it isn't served now. Nothing for all-day sections. */
export function ServedHours({ section, now, className = "" }: { section: Category; now: number; className?: string }) {
  const t = useT();
  const zone = useZone();
  if (!section.available_from || !section.available_to) return null;
  return (
    <p className={`text-[14px] leading-snug tabular-nums text-guest-muted ${className}`}>
      {t.served(section.available_from, section.available_to)}
      {!isServed(section, now, zone) && <span className="block">{t.notNow}</span>}
    </p>
  );
}

const DIETS = new Set(["vegetarian", "vegan", "gluten_free", "lactose_free", "spicy"]);

/** Diet labels as chips, then "Contains: …". Nothing when the kitchen hasn't recorded any. */
export function DietInfo({ codes, className = "" }: { codes?: string[]; className?: string }) {
  const t = useT();
  const shown = useFeature("allergens");
  if (!shown || !codes?.length) return null;
  const contains = codes.filter((c) => !DIETS.has(c));
  return (
    <div className={`flex flex-wrap items-center gap-1.5 text-[12px] ${className}`}>
      {codes
        .filter((c) => DIETS.has(c))
        .map((c) => (
          <span key={c} className="rounded-[6px] bg-guest-chip px-2 py-1">
            {t.diet[c] ?? c}
          </span>
        ))}
      {contains.length > 0 && (
        <span className="py-1 text-guest-muted">
          {t.contains}: {contains.map((c) => t.allergen[c] ?? c).join(", ")}
        </span>
      )}
    </div>
  );
}

export function Stepper({ value, min = 1, max = 50, label, onChange }: { value: number; min?: number; max?: number; label: string; onChange: (n: number) => void }) {
  const t = useT();
  const btn = `flex h-11 w-11 items-center justify-center rounded-g-sm disabled:opacity-30 ${focus}`;
  return (
    <div role="group" aria-label={label} className="flex flex-none items-center rounded-g-sm border border-guest-line">
      <button type="button" aria-label={t.fewer} disabled={value <= min} onClick={() => onChange(value - 1)} className={btn}>
        <Icon.Minus size={18} />
      </button>
      <span aria-live="polite" className="min-w-[22px] text-center font-semibold tabular-nums">
        {value}
      </span>
      <button type="button" aria-label={t.more} disabled={value >= max} onClick={() => onChange(value + 1)} className={btn}>
        <Icon.Plus size={18} />
      </button>
    </div>
  );
}

/** The round mark of a single choice. */
export const Dot = ({ on }: { on: boolean }) => (
  <span aria-hidden="true" className={`h-5 w-5 flex-none rounded-full border-guest-accent transition-[border-width] duration-200 ${on ? "border-[6px]" : "border-[1.5px] !border-guest-faint"}`} />
);

/** Top of an inner page: back, and a quiet line of context. */
export function PageTop({ to, children, right }: { to: string; children?: ReactNode; right?: ReactNode }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 px-4 py-3.5">
      <Link to={to} aria-label={t.back} className={roundBtn}>
        <Icon.Back size={19} />
      </Link>
      <div className="min-w-0 flex-1 text-[13px] text-guest-muted">{children}</div>
      {right}
    </div>
  );
}

/** Fixed to the bottom of the screen, as wide as the page column. */
export function BottomBar({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center">
      <div className={`pointer-events-auto w-full max-w-[560px] pb-[env(safe-area-inset-bottom)] ${className}`}>{children}</div>
    </div>
  );
}

const NAV_ICON = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  dining: "M4 16h16M6 16a6 6 0 0 1 12 0M12 7V5M3 19h18",
  requests: "M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20h4",
  stay: "M4 4h16v16H4zM8 9h8M8 13h8M8 17h5",
};

/** Home · Dining · Requests · My stay, with the open order above it. */
export function TabBar({ showCart = true }: { showCart?: boolean }) {
  const t = useT();
  const home = useHome();
  const canCall = useFeature("call_waiter");
  const tabs: [keyof typeof NAV_ICON, string][] = [
    ["home", home],
    ["dining", `${home}/menu`],
    ...(canCall ? ([["requests", `${home}/requests`]] as [keyof typeof NAV_ICON, string][]) : []),
    ["stay", `${home}/stay`],
  ];
  return (
    <BottomBar>
      {showCart && <CartButton />}
      <nav className="grid auto-cols-fr grid-flow-col border-t border-guest-line bg-guest-card">
        {tabs.map(([name, to]) => (
          <NavLink
            key={name}
            to={to}
            end={name === "home"}
            className={({ isActive }) =>
              `flex h-[62px] flex-col items-center justify-center gap-1 text-[12px] ${focus} ${isActive ? "font-semibold text-guest-accent" : "text-guest-muted"}`
            }
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={NAV_ICON[name]} />
            </svg>
            {t.nav[name]}
          </NavLink>
        ))}
      </nav>
    </BottomBar>
  );
}

function CartButton() {
  const t = useT();
  const home = useHome();
  const cart = useHotel((s) => s.cart);
  if (!cart.length) return null;
  return (
    <div className="px-4 pb-3">
      <Link to={`${home}/review`} className={`flex h-[58px] items-center justify-between rounded-g-sm bg-guest-ink px-5 text-guest-bg shadow-lift ${focus}`}>
        <span className="flex items-center gap-3 text-[15px]">
          <span className="flex h-7 min-w-[28px] items-center justify-center rounded-pill bg-guest-accent px-1.5 text-[13px] font-semibold tabular-nums text-guest-accent-ink">
            {cartCount(cart)}
          </span>
          {t.viewOrder}
        </span>
        <span className="font-semibold tabular-nums">{eur(cartTotal(cart))}</span>
      </Link>
    </div>
  );
}

export function PoweredBy({ className = "" }: { className?: string }) {
  const t = useT();
  return (
    <p className={`text-center text-[12px] ${className}`}>
      {t.poweredBy} <span className="font-serif font-semibold italic">tablio</span>
    </p>
  );
}
