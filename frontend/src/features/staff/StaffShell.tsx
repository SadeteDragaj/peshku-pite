/* Shared chrome for staff screens: Tablio charcoal header with the restaurant's logo and section
 * nav, and a login guard. */

import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { isLoggedIn, logout } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { connectRealtime, type ConnState } from "../../lib/realtime";
import { staffSocketUrl } from "../../lib/ws";
import { useTenant } from "../../lib/tenantConfig";

/** A member's role in this restaurant. What each may do is decided by the API
 * (backend app/core/permissions.py); the UI only hides what would be refused. */
export type StaffRole = "owner" | "manager" | "waiter" | "kitchen";
export const MANAGERS: StaffRole[] = ["owner", "manager"];

function tokenPayload(): { sub?: string; did?: string; role?: string; ts?: string; rs?: string; type?: string } | null {
  const token = localStorage.getItem("token");
  if (!token) return null;
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

export function currentRole(): StaffRole | null {
  const role = tokenPayload()?.role;
  // Tokens issued before owner/manager existed say "admin" until their next refresh
  return role === "admin" ? "owner" : ((role as StaffRole | undefined) ?? null);
}

export function currentUserId(): string | null {
  return tokenPayload()?.sub ?? null;
}

/** A paired kitchen display (device token), not a person. */
export function isDevice(): boolean {
  return tokenPayload()?.type === "device";
}

/** Slug of the tenant the stored token belongs to (tokens issued before 0012 call it "rs"). */
export function currentRestaurantSlug(): string | null {
  const p = tokenPayload();
  return p?.ts ?? p?.rs ?? null;
}

/** Redirects to /login unless a staff member of *this* restaurant with one of `roles` is signed in. */
export function RequireStaff({ roles, children }: { roles: StaffRole[]; children: ReactNode }) {
  const location = useLocation();
  const slug = useSlug();
  const role = currentRole();
  if (!isLoggedIn() || !role || !roles.includes(role) || currentRestaurantSlug() !== slug) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }
  return <>{children}</>;
}

const NAV: { to: string; label: string; roles: StaffRole[] }[] = [
  { to: "manager", label: "Menaxheri", roles: MANAGERS },
  { to: "waiter", label: "Kamarieri", roles: ["waiter", ...MANAGERS] },
  { to: "menu-manager", label: "Menyja", roles: MANAGERS },
  { to: "kitchen", label: "Kuzhina", roles: ["kitchen", "waiter", ...MANAGERS] },
];

/** Where each role starts after signing in (super-admins go to /admin). */
export const HOME_BY_ROLE: Record<string, string> = {
  owner: "manager",
  manager: "manager",
  waiter: "waiter",
  kitchen: "kitchen",
  admin: "manager",
};

/** The restaurant's logo on the header; the Tablio dot until it has one. */
function TenantLogo({ size, logo }: { size: number; logo?: string }) {
  if (logo) return <img src={logo} alt="" width={size} height={size} className="flex-none rounded-lg bg-white object-contain" style={{ width: size, height: size }} />;
  return (
    <span className="flex flex-none items-center justify-center rounded-lg bg-white/10" style={{ width: size, height: size }} aria-hidden="true">
      <span className="h-3 w-3 rounded-full bg-tablio-lime" />
    </span>
  );
}

export function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

export const clock = (d: Date) => d.toLocaleTimeString("sq-AL", { hour: "2-digit", minute: "2-digit", hour12: false });

const CONN_LABEL: Record<ConnState, string> = {
  connecting: "Po lidhet…",
  live: "Live",
  reconnecting: "Po rilidhet…",
  offline: "Pa internet",
};

/** Live / reconnecting / offline, always visible: a screen that isn't live may be missing orders. */
export function ConnBadge({ conn }: { conn: ConnState }) {
  const live = conn === "live";
  const tone = live ? "text-[#A7E3BE]" : conn === "offline" ? "text-[#F4A29A]" : "text-status-preparing";
  const dot = live ? "bg-status-ready" : conn === "offline" ? "bg-[#E5534B]" : "animate-pulse bg-status-preparing";
  return (
    <span
      role="status"
      data-testid="conn-badge"
      data-state={conn}
      className={`flex flex-none items-center gap-2 text-sm font-semibold ${tone}`}
      title={CONN_LABEL[conn]}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      <span className="hidden sm:inline">{CONN_LABEL[conn]}</span>
    </span>
  );
}

export function StaffHeader({ title, conn, children, large = false }: {
  title: string;
  conn?: ConnState;
  children?: ReactNode;
  large?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const role = currentRole();
  const now = useClock();
  const slug = useSlug();
  const tenant = useTenant().config;
  const links = NAV.filter((n) => role && n.roles.includes(role)).map((n) => ({ ...n, to: tenantPath(slug, n.to) }));

  return (
    <header
      className={`flex flex-none flex-wrap items-center gap-x-3 gap-y-2 bg-tablio-ink px-3 py-2 text-white md:gap-x-5 md:px-6 lg:flex-nowrap lg:py-0 ${
        large ? "lg:h-[92px]" : "lg:h-[72px]"
      }`}
    >
      <div className="flex flex-none items-center gap-2.5">
        <TenantLogo size={large ? 40 : 32} logo={tenant?.logo_url} />
        <span className={`hidden font-display font-extrabold lg:inline ${large ? "text-[30px]" : "text-[22px]"}`}>{title}</span>
      </div>
      {links.length > 1 && (
      <nav className="scroll-thin order-last flex w-full min-w-0 gap-1 overflow-x-auto rounded-[14px] bg-[#2C2F32] p-1 md:order-none md:w-auto">
        {links.map((n) => {
          const on = location.pathname.startsWith(n.to);
          return (
            <Link
              key={n.to}
              to={n.to}
              aria-current={on ? "page" : undefined}
              className={`flex h-11 flex-none items-center whitespace-nowrap rounded-[10px] px-3 text-[15px] font-bold md:h-12 md:px-5 md:text-base ${on ? "bg-white text-tablio-ink" : "text-[#C9CCCF]"}`}
            >
              {n.label}
            </Link>
          );
        })}
      </nav>
      )}
      {/* Below lg extra controls (e.g. kitchen filters) drop to their own row */}
      {children && (
        <div className="order-last flex w-full flex-wrap items-center gap-3 lg:order-none lg:w-auto lg:flex-nowrap">{children}</div>
      )}
      <div className="flex-1" />
      {conn !== undefined && <ConnBadge conn={conn} />}
      <span className={`hidden flex-none font-display font-bold tabular-nums lg:inline ${large ? "text-[34px]" : "text-2xl"}`}>{clock(now)}</span>
      <button
        onClick={() => {
          const device = isDevice();
          logout();
          navigate(device ? tenantPath(slug, "pair") : "/login");
        }}
        className="h-11 flex-none rounded-xl px-3 text-sm font-semibold text-[#C9CCCF] hover:bg-white/10"
      >
        Dil
      </button>
    </header>
  );
}

/** Live events for staff screens: replay after reconnect, `onResync` when the screen must reload. */
export function connectOrderSocket(
  onEvent: (evt: any) => void,
  onState: (conn: ConnState) => void,
  onResync: () => void = () => {},
) {
  const live = connectRealtime({ url: staffSocketUrl, onEvent, onState, onResync });
  return () => live.close();
}
