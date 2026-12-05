/* Shared chrome for staff screens: dark-teal header with section nav, and a login guard. */

import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { api, currentBranch, isLoggedIn, logout, setCurrentBranch } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { connectRealtime, type ConnState } from "../../lib/realtime";
import { staffSocketUrl } from "../../lib/ws";
import { FishMark } from "../tablet/ui";

/** A member's role in this restaurant. What each may do is decided by the API
 * (backend app/core/permissions.py); the UI only hides what would be refused. */
export type StaffRole = "owner" | "manager" | "waiter" | "kitchen";
export const MANAGERS: StaffRole[] = ["owner", "manager"];

function tokenPayload(): { sub?: string; did?: string; role?: string; rs?: string; type?: string } | null {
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

/** Slug of the restaurant the stored token belongs to. */
export function currentRestaurantSlug(): string | null {
  return tokenPayload()?.rs ?? null;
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

interface Branch {
  id: string;
  name: string;
}

/** Owners and managers with more than one branch pick which one the screens show. */
function BranchSwitcher() {
  const slug = useSlug();
  const role = currentRole();
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    if (!role || !MANAGERS.includes(role)) return;
    api.get<Branch[]>("/branches/").then(setBranches, () => setBranches([]));
  }, [role, slug]);
  if (branches.length < 2) return null;
  return (
    <label className="flex flex-none items-center gap-2 text-sm font-semibold text-[#D2E4DF]">
      <span className="hidden sm:inline">Dega</span>
      <select
        aria-label="Dega"
        value={currentBranch(slug) ?? ""}
        onChange={(e) => {
          setCurrentBranch(slug, e.target.value || null);
          window.location.reload(); // every screen and its socket start over in the new branch
        }}
        className="h-11 rounded-xl bg-[#24504F] px-3 text-brand-paper"
      >
        <option value="">Të gjitha degët</option>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </label>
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
  const tone = live ? "text-[#A5CFC8]" : conn === "offline" ? "text-[#F4A29A]" : "text-brand-amber";
  const dot = live ? "bg-brand-teal" : conn === "offline" ? "bg-[#E5534B]" : "animate-pulse bg-brand-amber";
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
  const links = NAV.filter((n) => role && n.roles.includes(role)).map((n) => ({ ...n, to: tenantPath(slug, n.to) }));

  return (
    <header
      className={`flex flex-none flex-wrap items-center gap-x-3 gap-y-2 bg-brand-ink px-3 py-2 text-brand-paper md:gap-x-5 md:px-6 lg:flex-nowrap lg:py-0 ${
        large ? "lg:h-[92px]" : "lg:h-[72px]"
      }`}
    >
      <div className="flex flex-none items-center gap-2.5">
        <FishMark size={large ? 40 : 32} />
        <span className={`hidden font-display font-extrabold lg:inline ${large ? "text-[30px]" : "text-[22px]"}`}>{title}</span>
      </div>
      {links.length > 1 && (
      <nav className="scroll-thin order-last flex w-full min-w-0 gap-1 overflow-x-auto rounded-[14px] bg-[#24504F] p-1 md:order-none md:w-auto">
        {links.map((n) => {
          const on = location.pathname.startsWith(n.to);
          return (
            <Link
              key={n.to}
              to={n.to}
              aria-current={on ? "page" : undefined}
              className={`flex h-11 flex-none items-center whitespace-nowrap rounded-[10px] px-3 text-[15px] font-bold md:h-12 md:px-5 md:text-base ${on ? "bg-brand-paper text-brand-ink" : "text-[#D2E4DF]"}`}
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
      <BranchSwitcher />
      {conn !== undefined && <ConnBadge conn={conn} />}
      <span className={`hidden flex-none font-display font-bold tabular-nums lg:inline ${large ? "text-[34px]" : "text-2xl"}`}>{clock(now)}</span>
      <button
        onClick={() => {
          const device = isDevice();
          logout();
          navigate(device ? tenantPath(slug, "pair") : "/login");
        }}
        className="h-11 flex-none rounded-xl px-3 text-sm font-semibold text-[#D2E4DF] hover:bg-white/10"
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
