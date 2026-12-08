/* Owner / manager admin: sidebar on desktop, top bar + drawer on tablets and phones.
 * Each section is shown only to roles whose permissions allow it (the API enforces it anyway). */

import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { logout } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { Avatar, Skeleton, StaffToast, can, useMe, type Me } from "../staff/kit";
import { useTenant } from "../../lib/tenantConfig";

export interface Section {
  path: string;
  label: string;
  perm: string;
  icon: ReactNode;
  live?: boolean;
}

const I = (d: string) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

export const SECTIONS: Section[] = [
  { path: "live", label: "Salla live", perm: "reports", icon: I("M3 12h4l3-8 4 16 3-8h4"), live: true },
  { path: "menu", label: "Menyja", perm: "edit_menu", icon: I("M4 6h16M4 12h16M4 18h10") },
  { path: "tables", label: "Tavolinat & QR", perm: "manage_tables", icon: I("M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z") },
  { path: "orders", label: "Porositë", perm: "orders_view", icon: I("M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6") },
  { path: "staff", label: "Stafi", perm: "staff_manage", icon: I("M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 19v-1a3 3 0 0 0-2-2.8M17 5.2a3 3 0 0 1 0 5.6") },
  { path: "reports", label: "Raportet", perm: "reports", icon: I("M4 20V10M10 20V4M16 20v-7M22 20H2") },
  { path: "settings", label: "Cilësimet", perm: "edit_menu", icon: I("M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z") },
];

export const allowedSections = (me: Me | null) => SECTIONS.filter((s) => can(me, s.perm));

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

export function AdminLayout() {
  const me = useMe();
  const slug = useSlug();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const logo = useTenant().config?.logo_url;
  useEffect(() => setOpen(false), [location.pathname]);

  if (!me) {
    return (
      <div className="flex h-dvh bg-guest-bg p-8">
        <Skeleton rows={4} className="w-full" />
      </div>
    );
  }
  const sections = allowedSections(me);
  const nav = (
    <nav aria-label="Paneli" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
      {sections.map((s) => (
        <NavLink
          key={s.path}
          to={tenantPath(slug, `admin/${s.path}`)}
          className={({ isActive }) =>
            `flex h-10 items-center gap-3 rounded-[10px] px-3 text-[14px] font-semibold transition-colors duration-200 ${isActive ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted hover:bg-tablio-chip hover:text-tablio-ink"}`
          }
        >
          {({ isActive }) => (
            <>
              {s.icon}
              <span className="flex-1">{s.label}</span>
              {s.live && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${isActive ? "bg-tablio-olive text-tablio-olive-ink" : "bg-tablio-chip"}`}>live</span>}
            </>
          )}
        </NavLink>
      ))}
      <div className="my-2 border-t border-tablio-line" />
      <Link to={tenantPath(slug, "waiter")} className="flex h-10 items-center gap-3 rounded-[10px] px-3 text-[14px] font-semibold text-tablio-muted hover:bg-tablio-chip hover:text-tablio-ink">
        Kamarieri ↗
      </Link>
      <Link to={tenantPath(slug, "kitchen")} className="flex h-10 items-center gap-3 rounded-[10px] px-3 text-[14px] font-semibold text-tablio-muted hover:bg-tablio-chip hover:text-tablio-ink">
        Kuzhina ↗
      </Link>
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2.5 px-1">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-tablio-ink" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-tablio-olive-tint" />
        </span>
        <span className="font-serif text-[22px] font-medium italic tracking-[-0.02em]">tablio</span>
      </div>
      <div className="flex items-center gap-3 rounded-xl bg-tablio-chip/60 p-2.5">
        {logo ? (
          <img src={logo} alt="" className="h-9 w-9 flex-none rounded-full bg-tablio-card object-cover" />
        ) : (
          <Avatar name={me.restaurant.name} size={40} dark />
        )}
        <span className="min-w-0">
          <span className="block truncate font-semibold leading-tight">{me.restaurant.name}</span>
          <span className="block text-xs text-guest-muted">/{me.restaurant.slug}</span>
        </span>
      </div>
      {nav}
      <div className="flex items-center gap-3 border-t border-tablio-line pt-3">
        <Avatar name={me.full_name || me.email} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{me.full_name || me.email}</span>
          <span className="block text-xs text-guest-muted">{ROLE_LABEL[me.role] ?? me.role}</span>
        </span>
        <button
          onClick={() => {
            logout();
            navigate("/login");
          }}
          className="h-10 rounded-lg px-2 text-sm font-semibold text-guest-muted hover:bg-guest-chip"
        >
          Dil
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-tablio-bg text-tablio-ink">
      <aside className="hidden w-[240px] flex-none lg:block">{sidebar}</aside>
      <div className="flex min-w-0 flex-1 flex-col lg:my-2 lg:mr-2 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-tablio-line lg:bg-tablio-card lg:shadow-soft">
        <header className="flex h-14 flex-none items-center gap-3 border-b border-tablio-line bg-tablio-card px-3 lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Hap menunë" className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-guest-chip">
            {I("M4 7h16M4 12h16M4 17h16")}
          </button>
          <span className="truncate font-serif tracking-[-0.015em] text-lg font-medium">{me.restaurant.name}</span>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          {sections.length ? <Outlet /> : <p className="p-8 text-center text-guest-muted">Roli juaj nuk ka qasje në panel.</p>}
        </main>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside onClick={(e) => e.stopPropagation()} className="h-full w-[280px] animate-pip-fade bg-tablio-bg shadow-lift">
            {sidebar}
          </aside>
        </div>
      )}
      <StaffToast />
    </div>
  );
}

/** /:slug/admin → the first section this role may open. */
export function AdminIndex() {
  const me = useMe();
  const slug = useSlug();
  if (!me) return null;
  const first = allowedSections(me)[0];
  return first ? <Navigate to={tenantPath(slug, `admin/${first.path}`)} replace /> : null;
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
