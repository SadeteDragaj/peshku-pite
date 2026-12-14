/* Staff top-bar pieces shared by the admin and the floor screens: thin line icons, the restaurant
 * block, the live dot, notifications, the theme switch and the person's menu. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ConnState } from "../../lib/realtime";
import { PREF_LABEL, nextPref, useResolvedTheme, useThemePref, type ThemePref } from "../../lib/staffTheme";
import { useTenant } from "../../lib/tenantConfig";
import { FEED_DOT, ago, useStaffFeed } from "./live";
import { Avatar, CONN_TEXT, useNow } from "./kit";

/* ------------------------------------------------------------------ icons */

export const ICON = {
  overview: "M4 20V10l8-6 8 6v10h-5v-6H9v6z",
  live: "M3 12h4l3-8 4 16 3-8h4",
  menu: "M4 6h16M4 12h16M4 18h10",
  tables: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z",
  orders: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  staff: "M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 19v-1a3 3 0 0 0-2-2.8M17 5.2a3 3 0 0 1 0 5.6",
  reports: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4",
  bell: "M18 16v-5a6 6 0 1 0-12 0v5l-2 2h16zM10 21h4",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  system: "M3 5h18v11H3zM8 20h8M12 16v4",
  collapse: "M15 6l-6 6 6 6",
  expand: "M9 6l6 6-6 6",
  burger: "M4 7h16M4 12h16M4 17h16",
  kitchen: "M6 13.9V21h12v-7.1a4 4 0 1 0-2.2-7.6 4 4 0 0 0-7.6 0A4 4 0 1 0 6 13.9zM6 17h12",
  waiter: "M4 18h16M5 15a7 7 0 0 1 14 0M12 8V6M10 6h4",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  key: "M15 14a5 5 0 1 0-4.6-3L3 18.4V21h3.5v-2.5H9V16h2l1.4-1.6A5 5 0 0 0 15 14zM16 8h.01",
  guests: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3.5 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  plus: "M12 5v14M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7",
  move: "M5 12h14M15 8l4 4-4 4M9 8l-4 4 4 4",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3",
  out: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
};

export function Icon({ d, size = 20, className = "" }: { d: string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-none ${className}`}>
      <path d={d} />
    </svg>
  );
}

/* ------------------------------------------------------------------ popovers */

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const iconBtn = "relative flex h-10 w-10 flex-none items-center justify-center rounded-full text-tablio-muted transition-colors duration-200 hover:bg-tablio-chip hover:text-tablio-ink";
const panel = "absolute right-0 top-12 z-50 animate-enter rounded-2xl border border-tablio-line/70 bg-tablio-card shadow-lift";

/* ------------------------------------------------------------------ pieces */

/** Logo, name and where it is ("branch"): the city from the guest texts, else the slug. */
export function RestaurantBlock({ compact = false }: { compact?: boolean }) {
  const { config, settings } = useTenant();
  const name = config?.name ?? "";
  const place = settings.guest.address || (config ? `/${config.slug}` : "");
  return (
    <div className="flex min-w-0 items-center gap-3" data-testid="restaurant-block">
      {config?.logo_url ? (
        <img src={config.logo_url} alt="" className="h-9 w-9 flex-none rounded-full bg-tablio-chip object-cover" />
      ) : (
        <Avatar name={name || "?"} size={36} dark />
      )}
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold leading-tight">{name}</span>
        {!compact && place && <span className="block truncate text-xs text-tablio-muted">{place}</span>}
      </span>
    </div>
  );
}

/** Live link: a dot that breathes while live; words only when something is wrong. */
export function LiveDot({ conn }: { conn: ConnState }) {
  const live = conn === "live";
  const color = live ? "bg-status-ready" : conn === "offline" ? "bg-status-alert" : "bg-status-preparing";
  return (
    <span role="status" data-testid="live-dot" data-state={conn} title={CONN_TEXT[conn]} className="flex flex-none items-center gap-2 rounded-full px-2.5 py-1.5 text-[13px] font-semibold text-tablio-muted">
      <span className="relative flex h-2.5 w-2.5">
        {live && <span className={`absolute inset-0 animate-pip-ring rounded-full ${color}`} />}
        <span className={`relative h-2.5 w-2.5 rounded-full ${color} ${live ? "" : "animate-pulse"}`} />
      </span>
      <span className={live ? "sr-only md:not-sr-only" : ""}>{live ? "Live" : CONN_TEXT[conn]}</span>
    </span>
  );
}

export function Notifications() {
  const { items, unread, markRead, clear } = useStaffFeed();
  const { open, setOpen, ref } = usePopover();
  const now = useNow(30_000);
  return (
    <div ref={ref} className="relative">
      <button
        aria-label={unread ? `Njoftimet (${unread} të reja)` : "Njoftimet"}
        aria-expanded={open}
        className={iconBtn}
        onClick={() => {
          setOpen(!open);
          markRead();
        }}
      >
        <Icon d={ICON.bell} />
        {unread > 0 && (
          <span key={unread} className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 animate-bump items-center justify-center rounded-full bg-status-alert px-1 text-[11px] font-bold text-tablio-on" data-testid="bell-badge">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Njoftimet" className={`${panel} w-[min(360px,calc(100vw-24px))]`}>
          <header className="flex items-center justify-between px-4 pb-2 pt-4">
            <span className="label-caps text-tablio-faint">Njoftimet</span>
            {items.length > 0 && (
              <button onClick={clear} className="text-xs font-semibold text-tablio-muted hover:text-tablio-ink">
                Pastro
              </button>
            )}
          </header>
          {items.length === 0 ? (
            <p className="px-4 pb-5 pt-1 text-sm text-tablio-muted">Asgjë e re. Porositë dhe thirrjet e mysafirëve shfaqen këtu.</p>
          ) : (
            <ul className="scroll-thin max-h-[360px] overflow-y-auto pb-2">
              {items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 border-t border-tablio-line/60 px-4 py-3 first:border-t-0">
                  <span className={`h-2 w-2 flex-none rounded-full ${FEED_DOT[i.kind]}`} />
                  <span className="min-w-0 flex-1 text-sm font-semibold">{i.title}</span>
                  <span className="flex-none text-xs text-tablio-faint">{ago(i.at, now)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

const PREF_ICON: Record<ThemePref, string> = { light: ICON.sun, dark: ICON.moon, system: ICON.system };

/** One tap cycles light → dark → device. */
export function ThemeToggle() {
  const { pref, set } = useThemePref();
  const resolved = useResolvedTheme();
  return (
    <button
      className={iconBtn}
      aria-label={`Pamja: ${PREF_LABEL[pref]}`}
      title={`Pamja: ${PREF_LABEL[pref]}${pref === "system" ? ` (${resolved === "dark" ? "e errët" : "e çelët"})` : ""}`}
      onClick={() => set(nextPref(pref))}
      data-testid="theme-toggle"
      data-pref={pref}
    >
      <Icon d={PREF_ICON[pref]} />
    </button>
  );
}

/** Avatar → name, role, theme choice, sign out. */
export function UserMenu({ name, role, onLogout, extra }: { name: string; role: string; onLogout: () => void; extra?: ReactNode }) {
  const { open, setOpen, ref } = usePopover();
  const { pref, set } = useThemePref();
  return (
    <div ref={ref} className="relative">
      <button aria-label="Llogaria" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-10 items-center rounded-full p-0.5 transition-shadow hover:ring-2 hover:ring-tablio-line">
        <Avatar name={name} size={36} />
      </button>
      {open && (
        <div role="menu" className={`${panel} w-64 p-2`}>
          <div className="px-3 pb-3 pt-2">
            <p className="truncate font-semibold">{name}</p>
            <p className="text-xs text-tablio-muted">{role}</p>
          </div>
          <div className="mx-1 mb-2 grid grid-cols-3 gap-1 rounded-xl bg-tablio-chip p-1" role="group" aria-label="Pamja">
            {(["light", "dark", "system"] as ThemePref[]).map((p) => (
              <button key={p} aria-pressed={pref === p} onClick={() => set(p)} className={`flex h-9 items-center justify-center rounded-lg text-xs font-semibold transition-colors ${pref === p ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted hover:text-tablio-ink"}`}>
                {PREF_LABEL[p]}
              </button>
            ))}
          </div>
          {extra}
          <button role="menuitem" onClick={onLogout} className="flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold text-tablio-muted hover:bg-tablio-chip hover:text-tablio-ink">
            <Icon d={ICON.out} size={18} /> Dil
          </button>
        </div>
      )}
    </div>
  );
}
