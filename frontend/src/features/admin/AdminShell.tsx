/* Owner / manager admin: sidebar on desktop, top bar + drawer on tablets and phones.
 * Each section is shown only to roles whose permissions allow it (the API enforces it anyway). */

import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { leaveSupport, logout } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { Avatar, Skeleton, StaffToast, can, hhmm, useMe, type Me } from "../staff/kit";

export interface Section {
  path: string;
  label: string;
  perm: string;
  /** Owners only (branding, subscription) – a hint in the nav, the permission decides */
  icon: ReactNode;
  live?: boolean;
  /** Only in the sales demo */
  demoOnly?: boolean;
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
  { path: "branding", label: "Pamja e markës", perm: "branding", icon: I("M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1-.8-1.4-.8-2.4 0-1 .8-1.6 1.8-1.6H17a4 4 0 0 0 4-4c0-4.6-4-8.4-9-8.4zM7.5 11.5h.01M10.5 7.5h.01M15.5 7.5h.01") },
  { path: "billing", label: "Abonimi", perm: "billing", icon: I("M3 7h18v10H3zM3 11h18M7 15h3") },
  { path: "make-it-yours", label: "Bëje tëndin", perm: "branding", demoOnly: true, icon: I("M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z") },
];

export const allowedSections = (me: Me | null) =>
  SECTIONS.filter((s) => can(me, s.perm) && (!s.demoOnly || !!me?.restaurant.is_demo));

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
          <h1 className="flex flex-wrap items-center gap-3 font-display text-2xl font-bold md:text-[32px]">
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
    <nav aria-label="Paneli" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      {sections.map((s) => (
        <NavLink
          key={s.path}
          to={tenantPath(slug, `admin/${s.path}`)}
          className={({ isActive }) =>
            `flex h-12 items-center gap-3 rounded-xl px-3.5 text-[15px] font-semibold ${isActive ? "bg-guest-ink text-white" : "text-guest-ink hover:bg-guest-chip"}`
          }
        >
          {({ isActive }) => (
            <>
              {s.icon}
              <span className="flex-1">{s.label}</span>
              {s.live && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${isActive ? "bg-[#C8F135] text-guest-ink" : "bg-guest-chip"}`}>live</span>}
              {s.demoOnly && <span className="rounded-full bg-[#C8F135] px-2 py-0.5 text-[11px] font-bold text-guest-ink">demo</span>}
            </>
          )}
        </NavLink>
      ))}
      <div className="my-2 border-t border-guest-line" />
      <Link to={tenantPath(slug, "waiter")} className="flex h-11 items-center gap-3 rounded-xl px-3.5 text-[15px] font-semibold text-guest-muted hover:bg-guest-chip">
        Kamarieri ↗
      </Link>
      <Link to={tenantPath(slug, "kitchen")} className="flex h-11 items-center gap-3 rounded-xl px-3.5 text-[15px] font-semibold text-guest-muted hover:bg-guest-chip">
        Kuzhina ↗
      </Link>
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2.5 px-1">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-guest-ink" aria-hidden="true">
          <span className="h-3.5 w-3.5 rounded-full bg-[#C8F135]" />
        </span>
        <span className="font-display text-2xl font-bold">tablio</span>
      </div>
      <div className="flex items-center gap-3 rounded-2xl border border-guest-line bg-guest-bg p-3">
        <Avatar name={me.restaurant.name} size={40} dark />
        <span className="min-w-0">
          <span className="block truncate font-bold leading-tight">{me.restaurant.name}</span>
          <span className="block text-xs text-guest-muted">/{me.restaurant.slug}</span>
        </span>
      </div>
      {me.role === "owner" && me.restaurant.live === false && (
        <Link to={tenantPath(slug, "onboarding")} className="flex items-center justify-between rounded-2xl bg-[#C8F135] px-4 py-3 font-bold">
          Vazhdo konfigurimin <span aria-hidden="true">→</span>
        </Link>
      )}
      {nav}
      <div className="flex items-center gap-3 border-t border-guest-line pt-3">
        <Avatar name={me.full_name || me.email} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold">{me.full_name || me.email}</span>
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
    <div className="flex h-dvh overflow-hidden bg-[#F3F4F2] text-guest-ink">
      <aside className="hidden w-[260px] flex-none border-r border-guest-line bg-white lg:block">{sidebar}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {me.support_until && <SupportBanner until={me.support_until} name={me.restaurant.name} />}
        <header className="flex h-14 flex-none items-center gap-3 border-b border-guest-line bg-white px-3 lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Hap menunë" className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-guest-chip">
            {I("M4 7h16M4 12h16M4 17h16")}
          </button>
          <span className="truncate font-display text-lg font-bold">{me.restaurant.name}</span>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          {sections.length ? <Outlet /> : <p className="p-8 text-center text-guest-muted">Roli juaj nuk ka qasje në panel.</p>}
        </main>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside onClick={(e) => e.stopPropagation()} className="h-full w-[280px] bg-white shadow-2xl">
            {sidebar}
          </aside>
        </div>
      )}
      <StaffToast />
    </div>
  );
}

/** Tablio support on time-limited access (English: the person reading it is Tablio staff). */
function SupportBanner({ until, name }: { until: string; name: string }) {
  const navigate = useNavigate();
  return (
    <div role="status" className="flex flex-none flex-wrap items-center gap-3 bg-guest-ink px-4 py-2 text-sm text-white">
      <span className="rounded-full bg-[#C8F135] px-2.5 py-0.5 text-xs font-bold text-guest-ink">SUPPORT</span>
      <span className="flex-1">
        Tablio support access to <b>{name}</b> · ends {hhmm(until)} · every change is logged and the owners were emailed
      </span>
      <button type="button" className="h-8 rounded-lg bg-white px-3 font-bold text-guest-ink" onClick={() => navigate(leaveSupport())}>
        Exit support
      </button>
    </div>
  );
}

/** /:slug/admin → the first section this role may open. */
export function AdminIndex() {
  const me = useMe();
  const slug = useSlug();
  if (!me) return null;
  if (me.role === "owner" && me.restaurant.live === false && !me.support_until) return <Navigate to={tenantPath(slug, "onboarding")} replace />;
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
        <div role="alert" className="mx-auto max-w-md rounded-2xl border border-guest-line bg-white p-8 text-center">
          <p className="font-display text-lg font-bold">Nuk keni qasje</p>
          <p className="mt-1 text-guest-muted">Kjo pjesë është për {perm === "branding" || perm === "billing" ? "pronarin" : "menaxherët"} e restorantit.</p>
        </div>
      </div>
    );
  return <>{children}</>;
}
