/* Waiter app, phone first. Bottom tabs: Tavolinat (floor plan by zone) · Njoftimet (swipe right =
 * "E mora", left = "Kryer") · Porositë (what's cooking on my tables) · Profili (my shift).
 * A table opens as a bottom sheet. On a tablet in landscape: notifications | floor | table.
 * Everything comes from GET /waiter/floor and reloads on live events. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, logout } from "../../lib/api";
import { PREF_LABEL, useStaffThemeRoot, useThemePref, type ThemePref } from "../../lib/staffTheme";
import { tenantPath, useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import { isUpcoming, startMs } from "../kds/schedule";
import { ICON, Icon, LiveDot, RestaurantBlock, ThemeToggle, UserMenu } from "../staff/chrome";
import {
  Avatar,
  ErrorState,
  ORDER_STATUS,
  Pill,
  ReconnectBar,
  Skeleton,
  StaffToast,
  TABLE_STATE,
  attempt,
  buzz,
  can,
  chime,
  dayLabel,
  hhmm,
  minutesSince,
  money,
  useLiveReload,
  useLoad,
  useMe,
  useNow,
} from "../staff/kit";
import { CountUp } from "../staff/live";
import { HOME_BY_ROLE, currentRole, currentUserId } from "../staff/StaffShell";
import type { FloorTable } from "../staff/types";
import { NOTICE_TEXT, byZone, isMine, notices, unseenCount, unfinished, type Notice } from "./feed";
import { SwipeCard } from "./SwipeCard";
import TableDetail from "./TableDetail";
import type { WaiterBrief } from "./types";
import { useNotificationPermission } from "./useNotificationPermission";

type Tab = "tables" | "feed" | "orders" | "profile";

export interface DaySummary {
  revenue: number;
  orders: number;
  items_sold: number;
  tabs: number;
  served: number;
  table_numbers: number[];
  responses?: number;
  avg_response_s?: number | null;
}

const ROLE_LABEL: Record<string, string> = { owner: "Pronar", manager: "Menaxher", waiter: "Kamarier", kitchen: "Kuzhinë" };
const greeting = (h = new Date().getHours()) => (h < 12 ? "Mirëmëngjes" : h < 18 ? "Mirëdita" : "Mirëmbrëma");

/** Minutes as "38′", or "2h 05′" past an hour. */
export const since = (min: number) => (min < 60 ? `${min}′` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}′`);

/** "1:24 min" / "45 sek" */
export const responseTime = (s: number | null | undefined) => {
  if (s == null) return "–";
  if (s < 60) return `${Math.round(s)} sek`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, "0")} min`;
};

export default function WaiterDashboard() {
  const me = useMe();
  const meId = me?.id ?? currentUserId();
  const slug = useSlug();
  const navigate = useNavigate();
  const lateMin = useTenant().settings.kitchen_late_min;
  const floorState = useLoad<FloorTable[]>("/waiter/floor");
  const floor = useMemo(() => floorState.data ?? [], [floorState.data]);
  const conn = useLiveReload(floorState.reload, (e) => !!e.event && e.event !== "settings_changed");
  const now = useNow(30_000);
  useNotificationPermission();
  useStaffThemeRoot();

  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    api.get<WaiterBrief[]>("/waiter/staff").then((ws) => setNames(Object.fromEntries(ws.map((w) => [w.id, w.name]))), () => {});
  }, []);

  const [scope, setScope] = useState<"mine" | "all" | null>(null);
  const myTables = floor.filter((t) => t.waiter_id === meId);
  const effectiveScope = scope ?? (myTables.length > 0 ? "mine" : "all");
  const [tab, setTab] = useState<Tab>("tables");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = floor.find((t) => t.id === selectedId) ?? null;

  const all = notices(floor, names);
  const feed = effectiveScope === "mine" ? all.filter((n) => isMine(n.table, meId)) : all;
  const badge = unseenCount(all, meId);

  // Sound + vibration for something new on my tables (not for what was there when the screen opened)
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!floorState.data) return;
    const mine = all.filter((n) => !n.takenBy && isMine(n.table, meId)).map((n) => n.id);
    if (seen.current === null) {
      seen.current = new Set(all.map((n) => n.id));
      return;
    }
    if (mine.some((id) => !seen.current!.has(id))) {
      chime();
      buzz();
    }
    for (const n of all) seen.current.add(n.id);
  }, [floorState.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const base = "Kamarieri · Tablio";
    document.title = badge ? `(${badge}) ${base}` : base;
    return () => void (document.title = "Tablio");
  }, [badge]);

  const perms = {
    place: me ? can(me, "place_order") : true,
    serve: me ? can(me, "order_serve") : true,
    void: me ? can(me, "order_void") : false,
    reassign: me ? can(me, "reassign_tables") : false,
  };

  const shown = effectiveScope === "mine" ? floor.filter((t) => isMine(t, meId)) : floor;
  const firstName = (me?.full_name || "").split(" ")[0];
  const role = currentRole();
  const signOut = () => {
    logout();
    navigate("/login");
  };
  const panelLink = role && role !== "waiter" ? tenantPath(slug, HOME_BY_ROLE[role] ?? "manager") : null;

  const scopeSwitch = (
    <div role="group" aria-label="Cilat tavolina" className="flex flex-none gap-1 self-start rounded-full bg-tablio-chip p-1">
      {(
        [
          ["mine", `Të miat · ${myTables.length}`],
          ["all", `Të gjitha · ${floor.length}`],
        ] as const
      ).map(([k, label]) => (
        <button
          key={k}
          onClick={() => setScope(k)}
          aria-pressed={effectiveScope === k}
          className={`h-9 rounded-full px-3.5 text-[13px] font-semibold transition-colors duration-200 ${effectiveScope === k ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const header = (
    <header className="flex flex-none items-center gap-3 border-b border-tablio-line/70 bg-tablio-card/85 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))] backdrop-blur-md lg:h-16 lg:px-5 lg:py-0">
      <div className="min-w-0 flex-1 lg:hidden">
        <p className="label-caps truncate text-tablio-faint">{me?.restaurant.name}</p>
        <h1 className="truncate font-serif text-[22px] font-medium leading-tight tracking-[-0.02em]">
          {greeting()}
          {firstName && `, ${firstName}`}
        </h1>
      </div>
      <div className="hidden min-w-0 flex-1 items-center gap-4 lg:flex">
        <RestaurantBlock />
        <span className="h-6 w-px flex-none bg-tablio-line" />
        <span className="truncate font-serif text-lg font-medium tracking-[-0.015em]">
          {greeting()}
          {firstName && `, ${firstName}`}
        </span>
      </div>
      <div className="hidden lg:block">{scopeSwitch}</div>
      <LiveDot conn={conn} />
      <div className="hidden items-center gap-1 lg:flex">
        <Link to={tenantPath(slug, "kitchen")} className="flex h-10 items-center rounded-full px-3 text-sm font-semibold text-tablio-muted hover:bg-tablio-chip hover:text-tablio-ink">
          Kuzhina
        </Link>
        {panelLink && (
          <Link to={panelLink} className="flex h-10 items-center rounded-full px-3 text-sm font-semibold text-tablio-muted hover:bg-tablio-chip hover:text-tablio-ink">
            Paneli
          </Link>
        )}
        <ThemeToggle />
        <UserMenu name={me?.full_name || me?.email || "?"} role={ROLE_LABEL[me?.role ?? ""] ?? ""} onLogout={signOut} />
      </div>
    </header>
  );

  if (!floorState.data) {
    return (
      <div className="flex h-dvh flex-col bg-tablio-bg text-tablio-ink">
        {header}
        <div className="p-4">
          {floorState.forbidden ? (
            <ErrorState text="Roli juaj nuk e sheh sallën." />
          ) : floorState.error ? (
            <ErrorState text={floorState.error} onRetry={() => void floorState.reload()} />
          ) : (
            <Skeleton rows={5} />
          )}
        </div>
      </div>
    );
  }

  const reload = () => void floorState.reload();
  const map = <FloorMap tables={shown} all={effectiveScope === "all"} meId={meId} now={now} lateMin={lateMin} selectedId={selectedId} onSelect={setSelectedId} />;
  const feedList = <Feed list={feed} now={now} meId={meId} onOpen={setSelectedId} onChanged={reload} />;
  const hero = feed.find((n) => n.kind === "ready" && !n.takenBy && n.table.waiter_id === meId);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-tablio-bg text-tablio-ink">
      {header}
      <ReconnectBar conn={conn} />

      {/* Tablet landscape / desktop: three panes */}
      <div className="hidden min-h-0 flex-1 gap-4 p-4 lg:grid lg:grid-cols-[300px_minmax(0,1fr)_380px] xl:grid-cols-[340px_minmax(0,1fr)_420px]">
        <aside aria-label="Njoftimet" className="flex min-h-0 flex-col gap-3">
          <h2 className="flex items-center gap-2 px-1">
            <span className="label-caps text-tablio-faint">Njoftimet</span>
            {badge > 0 && <Badge n={badge} />}
          </h2>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pr-1">{feedList}</div>
          <ShiftCard compact />
        </aside>
        <main className="scroll-thin min-h-0 overflow-y-auto pr-1">{map}</main>
        <aside aria-label="Detajet e tavolinës" className="min-h-0 overflow-hidden rounded-[20px] border border-tablio-line/70 bg-tablio-card shadow-soft">
          {selected ? (
            <TableDetail table={selected} floor={floor} meId={meId} can={perms} onChanged={reload} onClose={() => setSelectedId(null)} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
              <Icon d={ICON.tables} size={28} className="text-tablio-faint" />
              <p className="text-tablio-muted">Zgjidhni një tavolinë për porositë dhe veprimet.</p>
            </div>
          )}
        </aside>
      </div>

      {/* Phone and tablet portrait: one tab at a time */}
      <div className="scroll-none min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4 lg:hidden">
        {tab === "tables" && (
          <div className="flex flex-col gap-4">
            {scopeSwitch}
            {hero && (
              <div className="flex animate-enter flex-col gap-3 rounded-[20px] bg-status-ready p-4 text-tablio-on shadow-lift">
                <button onClick={() => setSelectedId(hero.table.id)} className="text-left">
                  <span className="label-caps opacity-80">Gati në pass</span>
                  <span className="mt-1 block font-serif text-2xl font-medium tracking-[-0.015em]">Tavolina {hero.table.number}</span>
                  <span className="block truncate text-sm opacity-90">{hero.detail}</span>
                </button>
                <button className="h-12 rounded-full bg-tablio-card font-semibold text-tablio-ink" onClick={() => void attempt(() => api.post(`/waiter/orders/${hero.ref}/pickup`, {})).then(reload)}>
                  E mora, po e çoj
                </button>
              </div>
            )}
            {map}
          </div>
        )}
        {tab === "feed" && (
          <div className="flex flex-col gap-3">
            <p className="px-1 text-xs text-tablio-faint">Rrëshqit djathtas: E mora · majtas: Kryer</p>
            {feedList}
          </div>
        )}
        {tab === "orders" && <OrdersList tables={shown} now={now} lateMin={lateMin} onOpen={setSelectedId} />}
        {tab === "profile" && (
          <div className="flex flex-col gap-4">
            <ShiftCard />
            <ProfileCard
              name={me?.full_name || me?.email || ""}
              role={ROLE_LABEL[me?.role ?? ""] ?? ""}
              tables={myTables.map((t) => t.number)}
              panelLink={panelLink}
              kitchenLink={tenantPath(slug, "kitchen")}
              onLogout={signOut}
            />
          </div>
        )}
      </div>
      <nav aria-label="Seksionet" className="grid flex-none grid-cols-4 border-t border-tablio-line/70 bg-tablio-card/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
        {(
          [
            ["tables", "Tavolinat", ICON.tables],
            ["feed", "Njoftimet", ICON.bell],
            ["orders", "Porositë", ICON.receipt],
            ["profile", "Profili", ICON.person],
          ] as const
        ).map(([k, label, icon]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            aria-current={tab === k ? "page" : undefined}
            className={`relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors duration-200 ${tab === k ? "text-tablio-ink" : "text-tablio-faint"}`}
          >
            <span className="relative">
              <Icon d={icon} size={22} />
              {k === "feed" && badge > 0 && (
                <span key={badge} className="absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] animate-bump items-center justify-center rounded-full bg-status-alert px-1 text-[10px] font-bold text-tablio-on" aria-label={`${badge} të reja`}>
                  {badge}
                </span>
              )}
            </span>
            {label}
            <span className={`absolute top-0 h-0.5 w-8 rounded-full transition-colors ${tab === k ? "bg-tablio-ink" : "bg-transparent"}`} />
          </button>
        ))}
      </nav>

      {selected && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/40 lg:hidden" onClick={() => setSelectedId(null)}>
          <div onClick={(e) => e.stopPropagation()} className="flex h-[92dvh] w-full animate-sheet-up flex-col overflow-hidden rounded-t-[28px] bg-tablio-card shadow-lift" role="dialog" aria-label={`Tavolina ${selected.number}`}>
            <button onClick={() => setSelectedId(null)} aria-label="Mbyll" className="flex h-6 flex-none items-center justify-center">
              <span className="h-1 w-10 rounded-full bg-tablio-line-strong" />
            </button>
            <div className="min-h-0 flex-1">
              <TableDetail table={selected} floor={floor} meId={meId} can={perms} onChanged={reload} onClose={() => setSelectedId(null)} />
            </div>
          </div>
        </div>
      )}
      <StaffToast />
    </div>
  );
}

function Badge({ n }: { n: number }) {
  return (
    <span aria-label={`${n} të reja`} className="flex h-5 min-w-5 animate-bump items-center justify-center rounded-full bg-status-alert px-1.5 text-[11px] font-bold text-tablio-on">
      {n}
    </span>
  );
}

/* ------------------------------------------------------------------ floor plan */

/** The glow and dot for each state; "late" = waiting longer than the kitchen's red threshold. */
const GLOW: Record<string, { ring: string; dot: string; text: string }> = {
  free: { ring: "border-tablio-line/70", dot: "bg-tablio-line-strong", text: "text-tablio-faint" },
  seated: { ring: "border-tablio-line-strong", dot: "bg-tablio-muted", text: "text-tablio-muted" },
  ordering: { ring: "border-status-new/60 shadow-[0_10px_28px_-12px_rgb(var(--t-s-new)/.7)]", dot: "bg-status-new", text: "text-status-new-deep" },
  waiting: { ring: "border-status-preparing/60 shadow-[0_10px_28px_-12px_rgb(var(--t-s-preparing)/.7)]", dot: "bg-status-preparing", text: "text-status-preparing-deep" },
  ready: { ring: "border-status-ready/70 shadow-[0_10px_30px_-10px_rgb(var(--t-s-ready)/.8)]", dot: "bg-status-ready", text: "text-status-ready-deep" },
  bill: { ring: "border-status-bill/70 shadow-[0_10px_30px_-10px_rgb(var(--t-s-bill)/.8)]", dot: "bg-status-bill", text: "text-status-bill-deep" },
  calling: { ring: "border-status-alert/80 shadow-[0_10px_32px_-8px_rgb(var(--t-s-alert)/.85)]", dot: "bg-status-alert animate-pulse", text: "text-status-alert-deep" },
  late: { ring: "border-status-alert/70 shadow-[0_10px_30px_-10px_rgb(var(--t-s-alert)/.7)]", dot: "bg-status-alert", text: "text-status-alert-deep" },
};

/** The tile's state; a table waiting longer than the kitchen's red threshold is "late". */
export const tileState = (t: FloorTable, now: number, lateMin: number) => (t.state === "waiting" && t.since && minutesSince(t.since, now) >= lateMin ? "late" : t.state);

function FloorMap({
  tables,
  all,
  meId,
  now,
  lateMin,
  selectedId,
  onSelect,
}: {
  tables: FloorTable[];
  all: boolean;
  meId: string | null;
  now: number;
  lateMin: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const zones = byZone(tables);
  const [zone, setZone] = useState<string | null>(null);
  const visible = zone ? zones.filter((z) => z.name === zone) : zones;
  if (!tables.length)
    return (
      <p className="rounded-[18px] border border-dashed border-tablio-line p-8 text-center text-tablio-muted">
        Nuk keni tavolina të caktuara. Shihni “Të gjitha”, ose kërkojini menaxherit t'ju caktojë.
      </p>
    );
  return (
    <div className="flex flex-col gap-5">
      {zones.length > 1 && (
        <div role="group" aria-label="Zona" className="scroll-none -mx-1 flex gap-2 overflow-x-auto px-1">
          {[null, ...zones.map((z) => z.name)].map((name) => (
            <button
              key={name ?? "all"}
              onClick={() => setZone(name)}
              aria-pressed={zone === name}
              className={`h-9 flex-none rounded-full px-4 text-[13px] font-semibold transition-colors duration-200 ${zone === name ? "bg-tablio-ink text-tablio-card" : "border border-tablio-line text-tablio-muted"}`}
            >
              {name ?? "Të gjitha zonat"}
            </button>
          ))}
        </div>
      )}
      {visible.map((z) => (
        <section key={z.name} aria-label={z.name}>
          <h2 className="mb-2.5 flex items-baseline gap-2 px-1">
            <span className="label-caps text-tablio-muted">{z.name}</span>
            <span className="text-xs text-tablio-faint">
              {z.tables.filter((t) => t.state !== "free").length} / {z.tables.length} të zëna
            </span>
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {z.tables.map((t, i) => {
              const key = tileState(t, now, lateMin);
              const g = GLOW[key];
              const label = key === "late" ? "Vonohet" : TABLE_STATE[t.state].label;
              const others = all && t.waiter_id && t.waiter_id !== meId;
              const from = t.seated_at ?? t.since;
              return (
                <button
                  key={t.id}
                  onClick={() => onSelect(t.id)}
                  aria-label={`Tavolina ${t.number}: ${label}`}
                  data-state={key}
                  style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}
                  className={`flex h-[118px] animate-enter flex-col justify-between rounded-[18px] border bg-tablio-card p-3.5 text-left transition-[transform,box-shadow] duration-300 ease-silk active:scale-[0.98] ${g.ring} ${others ? "opacity-50" : ""} ${
                    selectedId === t.id ? "ring-2 ring-tablio-ink ring-offset-2 ring-offset-tablio-bg" : ""
                  }`}
                >
                  <span className="flex items-start justify-between gap-1">
                    <span className="font-serif text-[34px] font-medium leading-none tracking-[-0.03em]">{t.number}</span>
                    {t.waiter_initials ? (
                      <span title={t.waiter_name} className="rounded-full bg-tablio-chip px-2 py-0.5 text-[11px] font-bold text-tablio-muted">
                        {t.waiter_initials}
                      </span>
                    ) : (
                      <span className={`mt-1.5 h-2.5 w-2.5 rounded-full ${g.dot}`} />
                    )}
                  </span>
                  <span className="flex flex-col gap-1">
                    <span className={`flex items-center gap-1.5 text-[12px] font-semibold leading-tight ${g.text}`}>
                      {t.waiter_initials && <span className={`h-2 w-2 flex-none rounded-full ${g.dot}`} />}
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="flex items-center gap-2 whitespace-nowrap text-[12px] font-semibold text-tablio-muted">
                      <span className="flex items-center gap-1" title={t.state === "free" ? "Vende" : "Mysafirë"} data-testid="guests">
                        <Icon d={ICON.guests} size={14} />
                        {t.state === "free" ? t.seats : (t.guests ?? `–/${t.seats}`)}
                      </span>
                      {t.state !== "free" && from && (
                        <span className="flex items-center gap-1" title="Ulur">
                          <Icon d={ICON.clock} size={14} />
                          {since(minutesSince(from, now))}
                        </span>
                      )}
                      {t.total > 0 && <span className="ml-auto whitespace-nowrap tabular-nums text-tablio-ink">{money(t.total)}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ notifications */

const KIND_STYLE: Record<string, string> = {
  ready: "bg-status-ready-tint text-status-ready-deep",
  waiter: "bg-status-alert-tint text-status-alert-deep",
  water: "bg-status-new-tint text-status-new-deep",
  bill: "bg-status-bill-tint text-status-bill-deep",
};

export function Feed({ list, now, meId, onOpen, onChanged }: { list: Notice[]; now: number; meId: string | null; onOpen: (id: string) => void; onChanged: () => void }) {
  const fresh = list.filter((n) => !n.takenBy);
  const taken = list.filter((n) => n.takenBy);
  if (!list.length)
    return (
      <div className="flex flex-col items-center gap-2 rounded-[18px] border border-dashed border-tablio-line p-8 text-center">
        <Icon d={ICON.check} size={26} className="text-status-ready" />
        <p className="font-semibold">Asgjë në pritje</p>
        <p className="text-sm text-tablio-muted">Thirrjet dhe porositë gati shfaqen këtu.</p>
      </div>
    );
  const run = (fn: () => Promise<unknown>, ok?: string) => void attempt(fn, ok).then(onChanged);
  const take = (n: Notice) => run(() => api.post(n.kind === "ready" ? `/waiter/orders/${n.ref}/pickup` : `/waiter/requests/${n.ref}/ack`, {}));
  const done = (n: Notice) =>
    run(
      () => api.post(n.kind === "ready" ? `/waiter/orders/${n.ref}/close` : `/waiter/requests/${n.ref}/done`, n.kind === "ready" ? { void: false } : {}),
      n.kind === "ready" ? `T${n.table.number}: u shërbye` : `T${n.table.number}: u krye`,
    );
  const card = (n: Notice) => {
    const mineTaken = n.takenById === meId;
    return (
      <SwipeCard key={n.id} label={`Tavolina ${n.table.number}: ${NOTICE_TEXT[n.kind]}`} onRight={n.takenBy ? null : () => take(n)} onLeft={() => done(n)}>
        <div className={`flex items-center gap-3 rounded-[18px] border border-tablio-line/70 p-3 ${n.takenBy ? "opacity-70" : "shadow-soft"}`}>
          <button onClick={() => onOpen(n.table.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
            <span className={`flex h-12 w-12 flex-none items-center justify-center rounded-[14px] font-serif text-xl font-medium ${KIND_STYLE[n.kind]}`}>{n.table.number}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold leading-tight">
                {NOTICE_TEXT[n.kind]}
                {n.detail && n.kind === "bill" && <span className="font-normal text-tablio-muted"> · {n.detail}</span>}
              </span>
              {n.kind === "ready" && <span className="block truncate text-sm text-tablio-muted">{n.detail}</span>}
              <span className="block text-xs text-tablio-faint">
                {since(minutesSince(n.at, now))} më parë{n.takenBy && ` · ${mineTaken ? "e more ju" : `e mori ${n.takenBy}`}`}
              </span>
            </span>
          </button>
          <div className="flex flex-none gap-1">
            {!n.takenBy && (
              <button aria-label="E mora" title="E mora" onClick={() => take(n)} className="flex h-10 w-10 items-center justify-center rounded-full bg-tablio-olive text-tablio-olive-ink">
                <Icon d={ICON.person} size={18} />
              </button>
            )}
            <button aria-label="Kryer" title="Kryer" onClick={() => done(n)} className="flex h-10 w-10 items-center justify-center rounded-full border border-tablio-line text-tablio-muted hover:text-tablio-ink">
              <Icon d={ICON.check} size={18} />
            </button>
          </div>
        </div>
      </SwipeCard>
    );
  };
  return (
    <div className="flex flex-col gap-2.5">
      <ul className="flex flex-col gap-2.5">{fresh.map(card)}</ul>
      {taken.length > 0 && (
        <>
          <h3 className="label-caps mt-3 px-1 text-tablio-faint">Të marra</h3>
          <ul className="flex flex-col gap-2.5">{taken.map(card)}</ul>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ orders */

const ORDER_RANK: Record<string, number> = { ready: 0, preparing: 1, pending: 2 };

function OrdersList({ tables, now, lateMin, onOpen }: { tables: FloorTable[]; now: number; lateMin: number; onOpen: (id: string) => void }) {
  const rows = tables
    .flatMap((t) => unfinished(t).map((o) => ({ t, o })))
    .sort((a, b) => (ORDER_RANK[a.o.status] ?? 9) - (ORDER_RANK[b.o.status] ?? 9) || startMs(a.o) - startMs(b.o));
  if (!rows.length)
    return (
      <div className="flex flex-col items-center gap-2 rounded-[18px] border border-dashed border-tablio-line p-8 text-center">
        <Icon d={ICON.receipt} size={26} className="text-tablio-faint" />
        <p className="font-semibold">S'ka porosi të hapura</p>
        <p className="text-sm text-tablio-muted">Porositë e tavolinave tuaja shfaqen këtu, deri sa të shërbehen.</p>
      </div>
    );
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map(({ t, o }) => {
        const age = minutesSince(o.start_at ?? o.created_at, now);
        const late = o.status !== "ready" && age >= lateMin;
        return (
          <li key={o.id}>
            <button onClick={() => onOpen(t.id)} className="flex w-full animate-enter items-center gap-3 rounded-[18px] border border-tablio-line/70 bg-tablio-card p-3 text-left shadow-soft">
              <span className="flex h-12 w-12 flex-none items-center justify-center rounded-[14px] bg-tablio-chip font-serif text-xl font-medium">{t.number}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{o.items.map((i) => `${i.quantity}× ${i.name ?? ""}`).join(", ")}</span>
                <span className={`block text-xs ${late ? "font-semibold text-status-alert-deep" : "text-tablio-faint"}`}>
                  {o.deliver_at && `Për ${dayLabel(o.deliver_at)} ${hhmm(o.deliver_at)}`}
                  {!isUpcoming(o, now) && `${o.deliver_at ? " · " : `${hhmm(o.created_at)} · `}${since(age)}`}
                  {late && " · vonohet"}
                </span>
              </span>
              <Pill className={ORDER_STATUS[o.status]?.pill ?? ""}>{ORDER_STATUS[o.status]?.label ?? o.status}</Pill>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------ profile */

export function ShiftCard({ compact = false }: { compact?: boolean }) {
  const s = useLoad<DaySummary>("/waiter/me/summary");
  if (s.forbidden) return compact ? null : <p className="rounded-[18px] bg-tablio-card p-6 text-center text-tablio-muted">Përmbledhja e turnit është për kamarierët.</p>;
  if (!s.data) return s.error ? <ErrorState text={s.error} onRetry={() => void s.reload()} /> : <Skeleton rows={1} />;
  const d = s.data;
  return (
    <section aria-label="Turni im" className="flex animate-enter flex-col gap-4 rounded-[20px] bg-tablio-ink p-5 text-tablio-card shadow-lift">
      <header className="flex items-center justify-between">
        <span className="label-caps opacity-60">Turni im sot</span>
        <button onClick={() => void s.reload()} className="text-xs font-semibold opacity-60 hover:opacity-100">
          Rifresko
        </button>
      </header>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <p className="font-serif text-[40px] font-medium leading-none tracking-[-0.03em]" data-testid="tables-served">
            <CountUp value={d.tabs} />
          </p>
          <p className="mt-1.5 text-xs opacity-70">tavolina të shërbyera</p>
        </div>
        <div>
          <p className="font-serif text-[40px] font-medium leading-none tracking-[-0.03em]" data-testid="avg-response">
            {responseTime(d.avg_response_s)}
          </p>
          <p className="mt-1.5 text-xs opacity-70">përgjigja mesatare{d.responses ? ` · ${d.responses} thirrje` : ""}</p>
        </div>
      </div>
      {!compact && (
        <dl className="grid grid-cols-3 gap-2 border-t border-tablio-card/15 pt-4 text-sm">
          {(
            [
              ["Shitje", money(d.revenue)],
              ["Porosi", String(d.orders)],
              ["Artikuj", String(d.items_sold)],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs opacity-60">{k}</dt>
              <dd className="font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function ProfileCard({ name, role, tables, panelLink, kitchenLink, onLogout }: { name: string; role: string; tables: number[]; panelLink: string | null; kitchenLink: string; onLogout: () => void }) {
  const { pref, set } = useThemePref();
  return (
    <section className="flex flex-col gap-4 rounded-[20px] border border-tablio-line/70 bg-tablio-card p-5">
      <div className="flex items-center gap-3">
        <Avatar name={name || "?"} size={48} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{name}</p>
          <p className="text-sm text-tablio-muted">
            {role} · {tables.length ? `Tavolinat ${tables.join(", ")}` : "pa tavolina të caktuara"}
          </p>
        </div>
      </div>
      <div>
        <p className="label-caps mb-2 text-tablio-faint">Pamja</p>
        <div className="grid grid-cols-3 gap-1 rounded-full bg-tablio-chip p-1" role="group" aria-label="Pamja">
          {(["light", "dark", "system"] as ThemePref[]).map((p) => (
            <button key={p} aria-pressed={pref === p} onClick={() => set(p)} className={`h-10 rounded-full text-[13px] font-semibold transition-colors ${pref === p ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted"}`}>
              {PREF_LABEL[p]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col">
        <Link to={kitchenLink} className="flex h-12 items-center justify-between border-t border-tablio-line/70 text-[15px] font-semibold">
          Ekrani i kuzhinës <span className="text-tablio-faint">›</span>
        </Link>
        {panelLink && (
          <Link to={panelLink} className="flex h-12 items-center justify-between border-t border-tablio-line/70 text-[15px] font-semibold">
            Paneli i menaxherit <span className="text-tablio-faint">›</span>
          </Link>
        )}
        <button onClick={onLogout} className="flex h-12 items-center justify-between border-t border-tablio-line/70 text-[15px] font-semibold text-status-alert-deep">
          Dil <Icon d={ICON.out} size={18} />
        </button>
      </div>
    </section>
  );
}
