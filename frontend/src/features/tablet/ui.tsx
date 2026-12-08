/* Shared building blocks for the guest tablet UI. */

import { useEffect, useState, type ReactNode, type SVGProps } from "react";
import { Link } from "react-router-dom";
import { STRINGS } from "./i18n";
import { DEFAULT_SETTINGS, useFeature, type GuestTexts } from "../../lib/tenantConfig";
import { useTablet } from "./store";
import { initials } from "./theme";
import type { MenuItem } from "./types";

export function useT() {
  return STRINGS[useTablet((s) => s.lang)];
}

/* ------------------------------------------------------------------ icons */

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 22, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const Icon = {
  Concierge: (p: IconProps) => (
    <Svg {...p}>
      <path d="M4 17a8 8 0 0 1 16 0M2.5 20h19M12 6V4M10.5 4h3" />
    </Svg>
  ),
  Plus: (p: IconProps) => (
    <Svg strokeWidth={1.6} {...p}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  ),
  Minus: (p: IconProps) => (
    <Svg strokeWidth={1.6} {...p}>
      <path d="M5 12h14" />
    </Svg>
  ),
  Close: (p: IconProps) => (
    <Svg strokeWidth={1.5} {...p}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  ),
  Back: (p: IconProps) => (
    <Svg strokeWidth={1.6} {...p}>
      <path d="M15 6l-6 6 6 6" />
    </Svg>
  ),
  Arrow: (p: IconProps) => (
    <Svg strokeWidth={1.6} {...p}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  ),
  Check: (p: IconProps) => (
    <Svg strokeWidth={2} {...p}>
      <path d="M5 12l5 5 9-10" />
    </Svg>
  ),
  Water: (p: IconProps) => (
    <Svg {...p}>
      <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />
    </Svg>
  ),
  Bell: (p: IconProps) => (
    <Svg {...p}>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </Svg>
  ),
  Receipt: (p: IconProps) => (
    <Svg {...p}>
      <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </Svg>
  ),
  Clock: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  ),
  Info: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </Svg>
  ),
  Edit: (p: IconProps) => (
    <Svg {...p}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </Svg>
  ),
  Trash: (p: IconProps) => (
    <Svg {...p}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </Svg>
  ),
  Send: (p: IconProps) => (
    <Svg strokeWidth={1.6} {...p}>
      <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />
    </Svg>
  ),
  Star: ({ filled, ...p }: IconProps & { filled?: boolean }) => (
    <Svg strokeWidth={1.3} fill={filled ? "currentColor" : "none"} {...p}>
      <path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7.1L12 17.3 5.8 21l1.6-7.1L2 9.2l7.1-.6z" />
    </Svg>
  ),
  Cash: (p: IconProps) => (
    <Svg {...p}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </Svg>
  ),
  Card: (p: IconProps) => (
    <Svg {...p}>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20M6 15h4" />
    </Svg>
  ),
  Pin: (p: IconProps) => (
    <Svg {...p}>
      <path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z" />
      <circle cx="12" cy="9" r="2.5" />
    </Svg>
  ),
  Instagram: (p: IconProps) => (
    <Svg {...p}>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
    </Svg>
  ),
  Glass: (p: IconProps) => (
    <Svg {...p}>
      <path d="M8 3h8l-1 7a3 3 0 0 1-6 0zM12 13v7M8 21h8" />
    </Svg>
  ),
  Table: (p: IconProps) => (
    <Svg {...p}>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M6 12v8M18 12v8" />
    </Svg>
  ),
  Hand: (p: IconProps) => (
    <Svg {...p}>
      <path d="M9 11V5a2 2 0 0 1 4 0v5" />
      <path d="M13 10V9a2 2 0 0 1 4 0v3" />
      <path d="M17 11a2 2 0 0 1 4 0v3a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3l-3-5a2 2 0 0 1 3-2l2 2" />
    </Svg>
  ),
};

/* ------------------------------------------------------------------ photos */

/** Uploaded dish photos (…/item/<name>.webp) also exist as a 480 px copy for small cards. */
export function photoSrcSet(url: string): string | undefined {
  const m = /^(\/media\/[^/]+\/item\/[A-Za-z0-9]+)\.webp$/.exec(url);
  return m ? `${m[1]}-480.webp 480w, ${url} 1200w` : undefined;
}

const PLATE_FOOD = [
  ["#C98B4A", "#E7C27D", "#6E8B4E"], // golden fried, herbs
  ["#B5523B", "#E39A5B", "#F3E0B5"], // tomato, paprika, cream
  ["#8A6A3F", "#D6B37A", "#4F6B3A"], // roasted, olive
  ["#D9A441", "#F2D7A0", "#A33C2C"], // citrus, chili
];
const seedOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** A plated dish drawn in soft gradients – for dishes with no photo yet. */
export function PlatedPlaceholder({ seed, className = "" }: { seed: string; className?: string }) {
  const h = seedOf(seed);
  const [a, b, c] = PLATE_FOOD[h % PLATE_FOOD.length];
  const ox = 44 + (h % 12);
  const oy = 46 + ((h >> 3) % 10);
  return (
    <div
      aria-hidden="true"
      data-testid="plated-placeholder"
      className={`absolute inset-0 ${className}`}
      style={{
        background: [
          `radial-gradient(9% 7% at ${ox + 14}% ${oy - 12}%, ${c} 0 55%, transparent 60%)`,
          `radial-gradient(6% 5% at ${ox - 16}% ${oy + 10}%, ${c} 0 50%, transparent 58%)`,
          `radial-gradient(18% 13% at ${ox}% ${oy}%, ${a} 0 45%, ${b} 70%, transparent 74%)`,
          `radial-gradient(26% 20% at ${ox + 6}% ${oy + 4}%, ${b}88 0 50%, transparent 72%)`,
          "radial-gradient(36% 30% at 50% 50%, #FFFFFF 0 66%, #EEE9E1 70% 78%, transparent 80%)",
          "radial-gradient(40% 34% at 52% 56%, rgba(0,0,0,.22) 0 60%, transparent 80%)",
          "radial-gradient(120% 90% at 50% 35%, #EFE6D8 0%, #D9CBB6 70%, #C9B79E 100%)",
        ].join(", "),
      }}
    />
  );
}

/** The dish photo, fading in slowly; a drawn plate until the owner uploads one (or if it fails). */
export function DishPhoto({
  item,
  className = "",
  dim = false,
  eager = false,
  imgClass = "",
  sizes = "(min-width: 900px) 33vw, 50vw",
}: {
  item: MenuItem;
  className?: string;
  dim?: boolean;
  eager?: boolean;
  imgClass?: string;
  sizes?: string;
}) {
  const [state, setState] = useState<"loading" | "ok" | "error">(item.image_url ? "loading" : "error");
  useEffect(() => setState(item.image_url ? "loading" : "error"), [item.image_url]);
  const srcSet = item.image_url ? photoSrcSet(item.image_url) : undefined;
  const positioned = /(^|\s)!?(absolute|fixed)(\s|$)/.test(className);
  return (
    <div className={`${positioned ? "" : "relative "}overflow-hidden bg-guest-chip ${className}`}>
      {(state !== "ok" || !item.image_url) && <PlatedPlaceholder seed={item.id} className={dim ? "opacity-50 grayscale" : ""} />}
      {item.image_url && state !== "error" && (
        <img
          src={item.image_url}
          srcSet={srcSet}
          sizes={srcSet ? sizes : undefined}
          alt=""
          onLoad={() => setState("ok")}
          onError={() => setState("error")}
          className={`absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-[900ms] ease-silk ${
            state === "ok" ? "scale-100 opacity-100" : "scale-[1.03] opacity-0"
          } ${dim ? "!opacity-40 grayscale" : ""} ${imgClass}`}
          loading={eager ? "eager" : "lazy"}
          draggable={false}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ restaurant */

export function useRestaurant() {
  return useTablet((s) => s.restaurant);
}

/** The restaurant's texts for guests (tagline, intro, hours…), empty until the config loads. */
export function useGuestTexts(): GuestTexts {
  return useTablet((s) => s.restaurant?.settings.guest) ?? DEFAULT_SETTINGS.guest;
}

/** The restaurant's logo in a rounded tile, or its initials until it has one. */
export function RestaurantMark({ size = 56, className = "" }: { size?: number; className?: string }) {
  const restaurant = useRestaurant();
  const logo = restaurant?.logo_url;
  const radius = size / 2;
  if (logo) {
    return (
      <img
        src={logo}
        alt={restaurant?.name ?? ""}
        width={size}
        height={size}
        style={{ width: size, height: size, borderRadius: radius }}
        className={`flex-none bg-guest-card object-cover ${className}`}
        draggable={false}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: radius, fontSize: Math.round(size * 0.36) }}
      className={`flex flex-none items-center justify-center bg-guest-action font-display font-semibold tracking-tight text-guest-action-ink ${className}`}
    >
      {initials(restaurant?.name ?? "")}
    </span>
  );
}

export function PoweredBy({ className = "" }: { className?: string }) {
  const t = useT();
  return (
    <span className={`text-sm text-guest-muted ${className}`}>
      {t.poweredBy} <strong className="font-serif font-semibold italic text-guest-ink">tablio</strong>
    </span>
  );
}

/* ------------------------------------------------------------------ allergens */

const FREE_FROM = new Set(["gluten_free", "lactose_free", "vegetarian", "vegan"]);

/** Allergen and diet labels: "contains" in amber, "free from" / diet in green. Nothing when not recorded. */
export function AllergenTags({ codes, large = false }: { codes?: string[]; large?: boolean }) {
  const t = useT();
  const shown = useFeature("allergens");
  if (!shown || !codes?.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t.allergens}>
      {codes.map((code) => (
        <li
          key={code}
          className={`rounded-pill font-semibold ${large ? "px-3.5 py-1.5 text-[14px]" : "px-2.5 py-1 text-[12px]"} ${
            FREE_FROM.has(code) ? "bg-guest-ok-tint text-guest-ok" : "bg-guest-warn-tint text-guest-warn"
          }`}
        >
          {t.allergen[code] ?? code}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ chrome */

/** Soft pill on the card surface – secondary actions ("Call waiter", "Bill"). */
export const outlineBtn =
  "flex items-center justify-center gap-2.5 rounded-pill bg-guest-card font-semibold text-guest-ink shadow-soft transition-[transform,background-color] duration-300 ease-silk active:scale-[0.98] disabled:opacity-50";

export function LangToggle({ className = "" }: { className?: string }) {
  const lang = useTablet((s) => s.lang);
  const setLang = useTablet((s) => s.setLang);
  if (!useFeature("english_menu")) return null;
  return (
    <div className={`flex flex-none gap-0.5 rounded-pill bg-guest-card p-1 shadow-soft ${className}`} role="group" aria-label="Gjuha / Language">
      {(["sq", "en"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`h-10 w-11 rounded-pill text-[13px] font-bold tracking-wide transition-colors duration-500 ease-silk md:h-12 md:w-[52px] md:text-[14px] ${
            lang === l ? "bg-guest-action text-guest-action-ink" : "text-guest-muted"
          }`}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** One tap: the waiter is called (tap again to cancel). Shows a short confirmation. */
export function CallWaiterButton({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const t = useT();
  const called = useTablet((s) => s.requests.some((r) => r.kind === "waiter"));
  const toggleWaiter = useTablet((s) => s.toggleWaiter);
  const showToast = useTablet((s) => s.showToast);
  const [busy, setBusy] = useState(false);
  const on = useFeature("call_waiter");
  if (!on) return null;
  const tap = async () => {
    setBusy(true);
    try {
      if (await toggleWaiter()) showToast(t.waiterNotified);
    } catch {
      showToast(t.errorGeneric);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={tap}
      disabled={busy}
      aria-pressed={called}
      aria-label={t.waiter}
      className={`${outlineBtn} ${called ? "!bg-guest-accent-tint ring-1 ring-guest-accent" : ""} ${className}`}
    >
      {called ? <Icon.Check size={20} /> : <Icon.Bell size={20} />}
      {!compact && <span>{called ? t.waiterCalled : t.waiter}</span>}
    </button>
  );
}

export function BillButton({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const t = useT();
  const requested = useTablet((s) => s.requests.some((r) => r.kind === "bill"));
  const setPanel = useTablet((s) => s.setPanel);
  return (
    <button
      onClick={() => setPanel("service")}
      aria-label={t.bill}
      className={`${outlineBtn} ${requested ? "!bg-guest-accent-tint ring-1 ring-guest-accent" : ""} ${className}`}
    >
      <Icon.Receipt size={20} />
      {!compact && <span>{requested ? t.billRequestedTag : t.bill}</span>}
    </button>
  );
}

/** Masthead: the restaurant + table on the left, waiter / bill / language (or *right*) on the right. */
export function GuestHeader({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  const t = useT();
  const restaurant = useRestaurant();
  const n = useTablet((s) => s.tableNumber);
  return (
    <header className="flex h-[68px] flex-none items-center gap-2 px-4 md:h-[88px] md:gap-3 md:px-10">
      <div className="flex min-w-0 flex-1 items-center gap-3 md:gap-4">
        {left ?? (
          <>
            <RestaurantMark size={38} className="md:hidden" />
            <RestaurantMark size={46} className="hidden md:flex" />
            <div className="flex min-w-0 flex-col gap-0.5 md:flex-row md:items-baseline md:gap-4">
              <span className="truncate font-display text-[19px] font-semibold leading-tight tracking-[-0.02em] md:text-[26px]">{restaurant?.name}</span>
              <span className="label-caps text-guest-muted">
                {t.table} {n}
              </span>
            </div>
          </>
        )}
      </div>
      {right ?? (
        <>
          <CallWaiterButton compact className="h-11 w-11 md:hidden" />
          <BillButton compact className="h-11 w-11 md:hidden" />
          <CallWaiterButton className="hidden h-12 px-5 text-[15px] md:flex" />
          <BillButton className="hidden h-12 px-5 text-[15px] md:flex" />
          <LangToggle />
        </>
      )}
    </header>
  );
}

export function TableChip() {
  const t = useT();
  const n = useTablet((s) => s.tableNumber);
  const restaurant = useRestaurant();
  return (
    <span className="hidden flex-none whitespace-nowrap text-[15px] text-guest-muted sm:inline">
      {restaurant?.name && `${restaurant.name} · `}
      {t.table} <strong className="text-guest-ink">{n}</strong>
    </span>
  );
}

export function BackButton({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      className="flex h-12 w-12 flex-none items-center justify-center rounded-pill bg-guest-card shadow-soft transition-transform duration-300 ease-silk active:scale-95 md:h-14 md:w-14"
    >
      <Icon.Back size={24} />
    </Link>
  );
}

export function Modal({
  label,
  onClose,
  children,
  className = "",
}: {
  label: string;
  onClose?: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-pip-fade bg-[rgba(38,41,31,.38)] backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`relative max-h-[100dvh] w-full animate-sheet-up overflow-y-auto rounded-t-sheet bg-guest-card shadow-lift sm:max-h-[calc(100dvh-48px)] sm:max-w-full sm:animate-pip-in sm:rounded-sheet ${/\bsm:!?w-/.test(className) ? "" : "sm:w-auto"} ${className}`}
      >
        {children}
      </div>
    </div>
  );
}

export function CloseButton({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  const t = useT();
  return (
    <button
      onClick={onClick}
      aria-label={t.close}
      className={`flex h-12 w-12 flex-none items-center justify-center rounded-pill bg-guest-card/90 shadow-soft backdrop-blur-md transition-transform duration-300 ease-silk active:scale-95 md:h-14 md:w-14 ${className}`}
    >
      <Icon.Close size={24} />
    </button>
  );
}

export function Stepper({
  value,
  onChange,
  min = 1,
  size = "md",
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  size?: "sm" | "md";
}) {
  const t = useT();
  const btn = size === "sm" ? "h-10 w-10" : "h-14 w-14";
  return (
    <div className="flex flex-none items-center rounded-pill bg-guest-bg">
      <button
        className={`${btn} flex items-center justify-center rounded-pill transition-colors duration-300 active:bg-guest-chip disabled:opacity-30`}
        aria-label={t.less}
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
      >
        <Icon.Minus size={size === "sm" ? 18 : 22} />
      </button>
      <span className={`text-center font-semibold tabular-nums ${size === "sm" ? "w-7 text-[17px]" : "w-8 text-xl"}`}>{value}</span>
      <button
        className={`${btn} flex items-center justify-center rounded-pill transition-colors duration-300 active:bg-guest-chip`}
        aria-label={t.more}
        onClick={() => onChange(value + 1)}
      >
        <Icon.Plus size={size === "sm" ? 18 : 22} />
      </button>
    </div>
  );
}

export function Toast() {
  const toast = useTablet((s) => s.toast);
  if (!toast) return null;
  return (
    <div
      role="status"
      className="fixed bottom-24 left-1/2 z-50 flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 animate-pip-in items-center gap-3 rounded-pill bg-guest-ink py-3 pl-3 pr-6 text-[15px] font-semibold text-guest-card shadow-lift md:bottom-8 md:text-base"
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-pill bg-guest-accent text-guest-accent-ink">
        <Icon.Check size={16} />
      </span>
      {toast}
    </div>
  );
}

/** The one main action per screen, in the restaurant's primary colour (olive by default). */
export const primaryBtn =
  "flex items-center justify-center gap-2.5 rounded-pill bg-guest-action font-semibold text-guest-action-ink transition-[transform,opacity] duration-300 ease-silk active:scale-[0.98] disabled:opacity-40";
/** Warm ink – the second main action ("View order", "Order something else"). */
export const darkBtn =
  "flex items-center justify-center gap-2.5 rounded-pill bg-guest-ink font-semibold text-guest-card transition-[transform,opacity] duration-300 ease-silk active:scale-[0.98] disabled:opacity-40";
export const secondaryBtn = outlineBtn;

/** Absolute paths inside the tablet app: usePath()("menu") → "/<slug>/t/7/menu". */
export function usePath() {
  const slug = useTablet((s) => s.slug);
  const n = useTablet((s) => s.tableNumber);
  return (sub = "") => `/${slug}/t/${n}${sub ? `/${sub}` : ""}`;
}

/** Display name for an item that was already sent: the kitchen snapshot is Albanian,
 *  so in EN mode look up the English name from the current menu. */
export function useSentName() {
  const lang = useTablet((s) => s.lang);
  const menu = useTablet((s) => s.menu);
  return (line: { menu_item_id: string; name: string }) => {
    if (lang !== "en") return line.name;
    for (const c of menu ?? []) {
      const found = c.items.find((i) => i.id === line.menu_item_id);
      if (found) return found.name_en || line.name;
    }
    return line.name;
  };
}
