/* Shared building blocks for the guest tablet UI. */

import { useState, type ReactNode, type SVGProps } from "react";
import { Link } from "react-router-dom";
import { STRINGS } from "./i18n";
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
      strokeWidth={2}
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
    <Svg strokeWidth={2.5} {...p}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  ),
  Minus: (p: IconProps) => (
    <Svg strokeWidth={2.5} {...p}>
      <path d="M5 12h14" />
    </Svg>
  ),
  Close: (p: IconProps) => (
    <Svg strokeWidth={2.2} {...p}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  ),
  Back: (p: IconProps) => (
    <Svg strokeWidth={2.2} {...p}>
      <path d="M15 6l-6 6 6 6" />
    </Svg>
  ),
  Arrow: (p: IconProps) => (
    <Svg strokeWidth={2.5} {...p}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  ),
  Check: (p: IconProps) => (
    <Svg strokeWidth={3} {...p}>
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
    <Svg strokeWidth={2.2} {...p}>
      <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />
    </Svg>
  ),
  Star: ({ filled, ...p }: IconProps & { filled?: boolean }) => (
    <Svg strokeWidth={1.6} fill={filled ? "currentColor" : "none"} {...p}>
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

/** Small fish mark drawn in the logo's colours (the full logo is /brand/logo-disc.png). */
export function FishMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M7 16 2 10.5v11z" fill="#E9963F" stroke="#183A3D" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M14 9.5c1-3 4-4 7-3l-1 3z" fill="#E9963F" stroke="#183A3D" strokeWidth="1.4" strokeLinejoin="round" />
      <path
        d="M7 16c3-5 8-8 13-8 5 0 8 4 9 8-1 4-4 8-9 8-5 0-10-3-13-8z"
        fill="#3E9A8E"
        stroke="#183A3D"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="23.5" cy="13.5" r="2.2" fill="#FFFDF8" stroke="#183A3D" strokeWidth="1" />
      <circle cx="24" cy="13.6" r="1" fill="#183A3D" />
      <path d="M14 17c1 2 3 3 5 3" fill="none" stroke="#183A3D" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/* ------------------------------------------------------------------ photos */

/** Uploaded dish photos (…/item/<name>.webp) also exist as a 480 px copy for small cards. */
export function photoSrcSet(url: string): string | undefined {
  const m = /^(\/media\/[^/]+\/item\/[A-Za-z0-9]+)\.webp$/.exec(url);
  return m ? `${m[1]}-480.webp 480w, ${url} 1200w` : undefined;
}

/** The dish photo, or a soft striped placeholder until the owner uploads one. */
export function DishPhoto({ item, className = "", dim = false, sizes = "(min-width: 900px) 33vw, 50vw" }: { item: MenuItem; className?: string; dim?: boolean; sizes?: string }) {
  const srcSet = item.image_url ? photoSrcSet(item.image_url) : undefined;
  return (
    <div className={`relative overflow-hidden bg-[#ECE7DF] ${className}`}>
      {item.image_url ? (
        <img
          src={item.image_url}
          srcSet={srcSet}
          sizes={srcSet ? sizes : undefined}
          alt=""
          className={`absolute inset-0 h-full w-full object-cover ${dim ? "opacity-40 grayscale" : ""}`}
          loading="lazy"
          draggable={false}
        />
      ) : (
        <div className={`photo-stripes absolute inset-0 ${dim ? "opacity-50" : ""}`} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ restaurant */

export function useRestaurant() {
  return useTablet((s) => s.restaurant);
}

/** The restaurant's logo in a rounded tile, or its initials until it has one. */
export function RestaurantMark({ size = 56, className = "" }: { size?: number; className?: string }) {
  const restaurant = useRestaurant();
  const logo = restaurant?.branding.logo_url;
  const radius = Math.round(size * 0.28);
  if (logo) {
    return (
      <img
        src={logo}
        alt={restaurant?.name ?? ""}
        width={size}
        height={size}
        style={{ width: size, height: size, borderRadius: radius }}
        className={`flex-none bg-guest-card object-contain ${className}`}
        draggable={false}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: radius, fontSize: Math.round(size * 0.36) }}
      className={`flex flex-none items-center justify-center bg-guest-ink font-display font-extrabold tracking-tight text-white ${className}`}
    >
      {initials(restaurant?.name ?? "")}
    </span>
  );
}

export function PoweredBy({ className = "" }: { className?: string }) {
  const t = useT();
  return (
    <span className={`text-sm text-guest-muted ${className}`}>
      {t.poweredBy} <strong className="font-bold text-guest-ink">tablio</strong>
    </span>
  );
}

/* ------------------------------------------------------------------ allergens */

const FREE_FROM = new Set(["gluten_free", "lactose_free", "vegetarian", "vegan"]);

/** Allergen and diet labels: "contains" in amber, "free from" / diet in green. Nothing when not recorded. */
export function AllergenTags({ codes, large = false }: { codes?: string[]; large?: boolean }) {
  const t = useT();
  if (!codes?.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t.allergens}>
      {codes.map((code) => (
        <li
          key={code}
          className={`rounded-full font-semibold ${large ? "px-3.5 py-1.5 text-[15px]" : "px-2.5 py-1 text-[13px]"} ${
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

export const outlineBtn =
  "flex items-center justify-center gap-2.5 rounded-2xl border border-guest-line bg-guest-card font-bold text-guest-ink active:scale-[0.99] disabled:opacity-50";

export function LangToggle({ className = "" }: { className?: string }) {
  const lang = useTablet((s) => s.lang);
  const setLang = useTablet((s) => s.setLang);
  return (
    <div className={`flex flex-none gap-1 rounded-2xl bg-guest-chip p-1 ${className}`} role="group" aria-label="Gjuha / Language">
      {(["sq", "en"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`h-10 w-11 rounded-xl text-[15px] font-bold md:h-12 md:w-[52px] md:text-[17px] ${
            lang === l ? "bg-guest-ink text-white" : "text-guest-ink"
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
      className={`${outlineBtn} ${called ? "!border-guest-ink !bg-guest-accent-tint" : ""} ${className}`}
    >
      {called ? <Icon.Check size={22} /> : <Icon.Concierge size={24} />}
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
      className={`${outlineBtn} ${requested ? "!border-guest-ink !bg-guest-accent-tint" : ""} ${className}`}
    >
      <Icon.Receipt size={22} />
      {!compact && <span>{requested ? t.billRequestedTag : t.bill}</span>}
    </button>
  );
}

/** Restaurant + table on the left, waiter / bill / language on the right. */
export function GuestHeader({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  const t = useT();
  const restaurant = useRestaurant();
  const n = useTablet((s) => s.tableNumber);
  return (
    <header className="flex h-[64px] flex-none items-center gap-2 border-b border-guest-line bg-guest-card px-3 md:h-[85px] md:gap-3 md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-3 md:gap-4">
        {left ?? (
          <>
            <RestaurantMark size={40} className="md:hidden" />
            <RestaurantMark size={48} className="hidden md:flex" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-display text-lg font-bold leading-tight md:text-[21px]">{restaurant?.name}</span>
              <span className="text-sm text-guest-muted md:text-base">
                {t.table} <strong className="text-guest-ink">{n}</strong>
              </span>
            </div>
          </>
        )}
      </div>
      {right ?? (
        <>
          <CallWaiterButton compact className="h-11 w-11 md:hidden" />
          <BillButton compact className="h-11 w-11 md:hidden" />
          <CallWaiterButton className="hidden h-[58px] px-5 text-[17px] md:flex" />
          <BillButton className="hidden h-[58px] px-5 text-[17px] md:flex" />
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
    <span className="hidden flex-none whitespace-nowrap text-base text-guest-muted sm:inline">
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
      className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl border border-guest-line bg-guest-card md:h-14 md:w-14"
    >
      <Icon.Back size={26} />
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
      <div className="absolute inset-0 animate-pip-fade bg-[rgba(22,24,26,.55)]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`relative max-h-[100dvh] w-full animate-pip-in overflow-y-auto rounded-t-[28px] bg-guest-card shadow-[0_40px_80px_rgba(0,0,0,.25)] sm:max-h-[calc(100dvh-48px)] sm:w-auto sm:max-w-full sm:rounded-[32px] ${className}`}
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
      className={`flex h-12 w-12 flex-none items-center justify-center rounded-full bg-guest-card shadow-sm ring-1 ring-guest-line md:h-14 md:w-14 ${className}`}
    >
      <Icon.Close size={26} />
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
  const btn = size === "sm" ? "h-10 w-10 rounded-xl" : "h-12 w-12 rounded-xl";
  return (
    <div className="flex flex-none items-center gap-1 rounded-2xl bg-guest-chip p-1">
      <button
        className={`${btn} flex items-center justify-center bg-guest-card disabled:opacity-40`}
        aria-label={t.less}
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
      >
        <Icon.Minus size={size === "sm" ? 18 : 22} />
      </button>
      <span className={`text-center font-display font-bold ${size === "sm" ? "w-8 text-lg" : "w-10 text-2xl"}`}>{value}</span>
      <button className={`${btn} flex items-center justify-center bg-guest-card`} aria-label={t.more} onClick={() => onChange(value + 1)}>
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
      className="fixed bottom-24 left-1/2 z-50 flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 animate-pip-in items-center gap-3 rounded-2xl bg-guest-ink px-5 py-3.5 text-base font-semibold text-white shadow-xl md:bottom-8 md:px-6 md:py-4 md:text-[17px]"
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-guest-accent text-guest-accent-ink">
        <Icon.Check size={16} />
      </span>
      {toast}
    </div>
  );
}

/** Filled with the restaurant's accent (lime by default) – the one main action per screen. */
export const primaryBtn =
  "flex items-center justify-center gap-2.5 rounded-2xl bg-guest-accent font-bold text-guest-accent-ink active:scale-[0.99] disabled:opacity-50";
/** Charcoal – secondary main action ("View order", "Order something else"). */
export const darkBtn =
  "flex items-center justify-center gap-2.5 rounded-2xl bg-guest-ink font-bold text-white active:scale-[0.99] disabled:opacity-50";
export const secondaryBtn = outlineBtn;

/** Absolute paths inside the tablet app: usePath()("menu") → "/peshku-i-pite/t/7/menu". */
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
