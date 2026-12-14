/* Owner / manager admin: sidebar on desktop, top bar + drawer on tablets and phones.
 * Each section is shown only to roles whose permissions allow it (the API enforces it anyway). */

import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { logout } from "../../lib/api";
import { useStaffThemeRoot } from "../../lib/staffTheme";
import { tenantPath, useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import { ICON, Icon, LiveDot, Notifications, RestaurantBlock, ThemeToggle, UserMenu } from "../staff/chrome";
import { Skeleton, StaffToast, can, useMe, type Me } from "../staff/kit";
import { EventToasts, useStaffFeedSocket } from "../staff/live";

export interface Section {
  path: string;
  label: string;
  perm: string;
  icon: ReactNode;
  live?: boolean;
  /** Only in hotels */
  hotel?: boolean;
}

const I = (d: string) => <Icon d={d} />;

export const SECTIONS: Section[] = [
  { path: "overview", label: "Përmbledhje", perm: "reports", icon: I(ICON.overview) },
  { path: "live", label: "Salla live", perm: "reports", icon: I(ICON.live), live: true },
  { path: "rooms", label: "Recepsioni", perm: "stays", icon: I(ICON.key), hotel: true },
  { path: "menu", label: "Menyja", perm: "edit_menu", icon: I(ICON.menu) },
  { path: "tables", label: "Tavolinat & QR", perm: "manage_tables", icon: I(ICON.tables) },
  { path: "orders", label: "Porositë", perm: "orders_view", icon: I(ICON.orders) },
  { path: "staff", label: "Stafi", perm: "staff_manage", icon: I(ICON.staff) },
  { path: "reports", label: "Raportet", perm: "reports", icon: I(ICON.reports) },
  { path: "settings", label: "Cilësimet", perm: "edit_menu", icon: I(ICON.settings) },
];

export const allowedSections = (me: Me | null, hotel = false) => SECTIONS.filter((s) => can(me, s.perm) && (hotel || !s.hotel));

const ROLE_LABEL: Record<string, string> = { owner: "Pronar", manager: "Menaxher", waiter: "Kamarier", kitchen: "Kuzhinë" };

/** Page frame: title, one line of context, actions on the right. */
export function Page({ title, sub, actions, children, badge }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; badge?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Tablio`;
  }, [title]);
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-4 md:p-6 lg:p-8">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-3 font-serif text-2xl font-medium tracking-[-0.02em] md:text-[30px]">
            {title} {badge}
          </h1>
          {sub && <p className="mt-1 text-[15px] text-guest-muted">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

const RAIL_KEY = "tablio-sidebar";

export function AdminLayout() {
  const me = useMe();
  const slug = useSlug();
  const navigate = useNavigate();
  const location = useLocation();
  const hotel = useTenant().settings.venue === "hotel";
  const [open, setOpen] = useState(false);
  const [slim, setSlim] = useState(() => localStorage.getItem(RAIL_KEY) === "slim");
  useStaffThemeRoot();
  const conn = useStaffFeedSocket(!!me);
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => localStorage.setItem(RAIL_KEY, slim ? "slim" : "wide"), [slim]);

  if (!me) {
    return (
      <div className="flex h-dvh bg-tablio-bg p-8">
        <Skeleton rows={4} className="w-full" />
      </div>
    );
  }
  const sections = allowedSections(me, hotel);
  const signOut = () => {
    logout();
    navigate("/login");
  };

  const item = (narrow: boolean) =>
    ({ isActive }: { isActive: boolean }) =>
      `group flex h-10 items-center gap-3 rounded-[12px] text-[14px] font-semibold transition-colors duration-200 ${narrow ? "justify-center px-0" : "px-3"} ${
        isActive ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted hover:bg-tablio-chip/70 hover:text-tablio-ink"
      }`;

  const sidebar = (narrow: boolean) => (
    <div className="flex h-full flex-col gap-5 px-3 py-4">
      <div className={`flex h-9 items-center gap-2.5 ${narrow ? "justify-center" : "px-2"}`}>
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-tablio-ink" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-tablio-olive-tint" />
        </span>
        {!narrow && <span className="font-serif text-[22px] font-medium italic tracking-[-0.02em]">tablio</span>}
      </div>
      <nav aria-label="Paneli" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {!narrow && <p className="label-caps px-3 pb-2 text-tablio-faint">Paneli</p>}
        {sections.map((s) => (
          <NavLink key={s.path} to={tenantPath(slug, `manager/${s.path}`)} className={item(narrow)} title={narrow ? s.label : undefined} aria-label={narrow ? s.label : undefined}>
            {({ isActive }) => (
              <>
                <span className="relative">
                  {s.icon}
                  {narrow && s.live && <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-status-ready" />}
                </span>
                {!narrow && <span className="flex-1 truncate">{s.label}</span>}
                {!narrow && s.live && <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${isActive ? "bg-tablio-olive text-tablio-olive-ink" : "bg-tablio-chip text-tablio-muted"}`}>live</span>}
              </>
            )}
          </NavLink>
        ))}
        <div className="my-3 border-t border-tablio-line/70" />
        {!narrow && <p className="label-caps px-3 pb-2 text-tablio-faint">Ekranet</p>}
        <Link to={tenantPath(slug, "waiter")} className={item(narrow)({ isActive: false })} title={narrow ? "Kamarieri" : undefined} aria-label={narrow ? "Kamarieri" : undefined}>
          <Icon d={ICON.waiter} />
          {!narrow && <span className="flex-1">Kamarieri</span>}
        </Link>
        <Link to={tenantPath(slug, "kitchen")} className={item(narrow)({ isActive: false })} title={narrow ? "Kuzhina" : undefined} aria-label={narrow ? "Kuzhina" : undefined}>
          <Icon d={ICON.kitchen} />
          {!narrow && <span className="flex-1">Kuzhina</span>}
        </Link>
      </nav>
      <button
        onClick={() => setSlim(!narrow)}
        aria-label={narrow ? "Zgjero menunë" : "Ngushto menunë"}
        className={`hidden h-10 items-center gap-3 rounded-[12px] text-[13px] font-semibold text-tablio-faint transition-colors hover:bg-tablio-chip/70 hover:text-tablio-ink lg:flex ${narrow ? "justify-center" : "px-3"}`}
      >
        <Icon d={narrow ? ICON.expand : ICON.collapse} size={18} />
        {!narrow && "Ngushto"}
      </button>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-tablio-bg text-tablio-ink">
      <aside data-testid="sidebar" data-slim={slim} className={`hidden flex-none transition-[width] duration-300 ease-silk lg:block ${slim ? "w-[76px]" : "w-[236px]"}`}>
        {sidebar(slim)}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col lg:my-2 lg:mr-2 lg:overflow-hidden lg:rounded-[20px] lg:border lg:border-tablio-line/70 lg:bg-tablio-card lg:shadow-soft">
        <header className="flex h-16 flex-none items-center gap-2 border-b border-tablio-line/70 bg-tablio-card/85 px-3 backdrop-blur-md md:px-5">
          <button onClick={() => setOpen(true)} aria-label="Hap menunë" className="flex h-10 w-10 items-center justify-center rounded-full text-tablio-muted hover:bg-tablio-chip lg:hidden">
            <Icon d={ICON.burger} />
          </button>
          <RestaurantBlock />
          <div className="flex-1" />
          <LiveDot conn={conn} />
          <Notifications />
          <ThemeToggle />
          <UserMenu name={me.full_name || me.email} role={ROLE_LABEL[me.role] ?? me.role} onLogout={signOut} />
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          {sections.length ? <Outlet /> : <p className="p-8 text-center text-tablio-muted">Roli juaj nuk ka qasje në panel.</p>}
        </main>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside onClick={(e) => e.stopPropagation()} className="h-full w-[264px] animate-pip-fade bg-tablio-bg shadow-lift">
            {sidebar(false)}
          </aside>
        </div>
      )}
      <EventToasts />
      <StaffToast />
    </div>
  );
}

/** /:slug/manager → the first section this role may open. */
export function AdminIndex() {
  const me = useMe();
  const slug = useSlug();
  if (!me) return null;
  const first = allowedSections(me)[0];
  return first ? <Navigate to={tenantPath(slug, `manager/${first.path}`)} replace /> : null;
}

/** Wraps a section: if this role may not open it, say so instead of a broken page. */
export function Guard({ perm, children }: { perm: string; children: ReactNode }) {
  const me = useMe();
  if (!me) return <Skeleton rows={4} className="p-8" />;
  if (!can(me, perm))
    return (
      <div className="p-8">
        <div role="alert" className="mx-auto max-w-md rounded-xl border border-guest-line bg-tablio-card p-8 text-center">
          <p className="font-serif tracking-[-0.015em] text-lg font-medium">Nuk keni qasje</p>
          <p className="mt-1 text-guest-muted">Kjo pjesë është për menaxherët e restorantit.</p>
        </div>
      </div>
    );
  return <>{children}</>;
}
