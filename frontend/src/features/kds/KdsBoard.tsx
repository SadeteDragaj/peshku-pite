/* Kitchen display (large tablet / TV, landscape): New → Preparing → Ready columns, station filter,
 * ticket timers with the restaurant's own amber / red thresholds, item tick-offs, the all-day panel
 * (what to cook now, mark sold out), recall of the last 20 completed tickets, new-order chime. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, logout } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { toMs } from "../../lib/time";
import { HOME_BY_ROLE, clock, currentRole, isDevice, useClock } from "../staff/StaffShell";
import { LivePill, ReconnectBar, StaffToast, attempt, can, chime, dayLabel, errText, hhmm, shortId, toast, useMe } from "../staff/kit";
import type { OpsSettings, Station } from "../staff/types";
import OrderCard, { visibleItems } from "./OrderCard";
import { connectKdsSocket, onKdsEvent, useKdsStore } from "./kdsStore";
import { isUpcoming, startMs } from "./schedule";
import type { Order } from "./types";

interface MenuRow {
  id: string;
  name: string;
  station: string;
  available: boolean;
  sold_out_at: string | null;
}

const DEFAULT_SETTINGS: OpsSettings = {
  kitchen_warn_min: 8,
  kitchen_late_min: 15,
  ticket_target_min: 15,
  stations: [
    { code: "kitchen", name: "Kuzhina" },
    { code: "bar", name: "Bari" },
  ],
};
const FRESH_MS = 90_000;
const stationKey = (slug: string) => `tablio:${slug}:kds-station`;

async function loadMenu(): Promise<MenuRow[]> {
  const rows: MenuRow[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await api.get<{ items: MenuRow[]; pages: number }>(`/menu/items?page=${page}&page_size=100`);
    rows.push(...res.items);
    if (page >= res.pages) break;
  }
  return rows;
}

export default function KdsBoard() {
  const slug = useSlug();
  const me = useMe();
  const role = currentRole();
  const orders = useKdsStore((s) => s.orders);
  const loaded = useKdsStore((s) => s.loaded);
  const conn = useKdsStore((s) => s.conn);
  const { updateStatus, toggleItem, undo } = useKdsStore.getState();
  const completed = useKdsStore((s) => s.completed);

  // Who may do what (the API decides; this only hides what would be refused)
  const canPrep = me ? can(me, "order_prep") : role !== "waiter";
  const canServe = me ? can(me, "order_serve") : role !== "kitchen";
  const canSoldOut = me ? can(me, "toggle_sold_out") : role !== "waiter";

  const [settings, setSettings] = useState<OpsSettings>(DEFAULT_SETTINGS);
  const [menu, setMenu] = useState<MenuRow[]>([]);
  const [station, setStationState] = useState<string>(() => localStorage.getItem(stationKey(slug)) ?? "all");
  const setStation = (s: string) => {
    setStationState(s);
    localStorage.setItem(stationKey(slug), s);
  };
  const [recallOpen, setRecallOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => connectKdsSocket(), []);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Settings and menu: loaded once, again when someone changes them
  useEffect(() => {
    const getSettings = () => api.get<OpsSettings>("/restaurant/settings").then(setSettings, () => {});
    const getMenu = () => loadMenu().then(setMenu, () => {});
    void getSettings();
    void getMenu();
    void useKdsStore.getState().loadCompleted().catch(() => {});
    return onKdsEvent((evt) => {
      if (evt.event === "settings_changed") void getSettings();
      if (evt.event === "menu_changed") void getMenu();
      const st = evt.order?.status ?? evt.new_status;
      if (st === "ready" || st === "served" || evt.undo) void useKdsStore.getState().loadCompleted().catch(() => {});
    });
  }, []);

  // A station that no longer exists falls back to everything
  useEffect(() => {
    if (station !== "all" && !settings.stations.some((s) => s.code === station)) setStation("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  // New tickets: chime + highlight. Tickets present at the first load are not "new".
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Record<string, number>>({});
  // Scheduled orders are "new" when they come due, not when the guest sends them
  const waiting = Object.values(orders).filter((o) => isUpcoming(o, now)).length;
  useEffect(() => {
    if (!loaded) return;
    const due = Object.values(orders).filter((o) => !isUpcoming(o, Date.now()));
    if (seen.current === null) {
      seen.current = new Set(due.map((o) => o.id));
      return;
    }
    const arrived = due.filter((o) => o.status === "pending" && !seen.current!.has(o.id) && (station === "all" || visibleItems(o, station).length > 0));
    for (const o of due) seen.current.add(o.id);
    if (arrived.length) {
      chime();
      setFresh((f) => ({ ...f, ...Object.fromEntries(arrived.map((o) => [o.id, Date.now()])) }));
    }
  }, [orders, loaded, station, waiting]);

  const nameOf = useMemo(() => {
    const m = new Map(settings.stations.map((s) => [s.code, s.name]));
    return (code: string) => m.get(code) ?? code;
  }, [settings]);

  const sorted = Object.values(orders).sort((a, b) => startMs(a) - startMs(b));
  const all = sorted.filter((o) => !isUpcoming(o, now));
  const atStation = (o: Order, s = station) => visibleItems(o, s).length > 0;
  const later = sorted.filter((o) => isUpcoming(o, now) && atStation(o));
  const column = (status: Order["status"]) => all.filter((o) => o.status === status && atStation(o));
  const inProgress = (s: string) => all.filter((o) => (o.status === "pending" || o.status === "preparing") && atStation(o, s)).length;
  const ready = column("ready").sort((a, b) => toMs(a.ready_at ?? a.updated_at) - toMs(b.ready_at ?? b.updated_at));

  const act = (fn: () => Promise<unknown>) => void fn().catch((e) => toast(errText(e), "error"));
  const onUndo = (o: Order) => {
    if (o.status === "pending") return;
    act(async () => {
      await undo(o.id);
      toast(`T${o.table_number ?? ""} u kthye një hap mbrapa`);
    });
  };

  const columns: { status: Order["status"]; title: string; dot: string; list: Order[] }[] = [
    { status: "pending", title: "Të reja", dot: "bg-kitchen-new", list: column("pending") },
    { status: "preparing", title: "Në përgatitje", dot: "bg-kitchen-preparing", list: column("preparing") },
    { status: "ready", title: "Gati për servirje", dot: "bg-kitchen-ready", list: ready },
  ];

  return (
    <div className="flex h-dvh flex-col overflow-hidden night-grain bg-kitchen-bg text-kitchen-ink">
      <KitchenHeader
        restaurant={me?.restaurant.name ?? ""}
        stations={settings.stations}
        station={station}
        setStation={setStation}
        count={inProgress}
        recallCount={completed.length}
        onRecall={() => {
          setRecallOpen(true);
          act(() => useKdsStore.getState().loadCompleted());
        }}
        conn={conn}
        homeLink={role && role !== "kitchen" ? tenantPath(slug, HOME_BY_ROLE[role] ?? "waiter") : null}
      />
      <ReconnectBar conn={conn} />

      <main className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 lg:gap-4 lg:p-4">
        {columns.map((c) => (
          <section key={c.status} aria-label={c.title} className="flex min-w-[300px] flex-1 flex-col rounded-[24px] bg-kitchen-column">
            <h2 className="flex flex-none items-center gap-2.5 px-4 py-3 font-serif text-xl font-medium tracking-[-0.01em]">
              <span className={`h-3 w-3 rounded-full ${c.dot}`} />
              {c.title}
              <span className="rounded-full bg-kitchen-raised px-2.5 py-0.5 text-sm font-semibold tabular-nums text-kitchen-muted">{c.list.length}</span>
            </h2>
            <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3">
              {c.list.map((o) => (
                <OrderCard
                  key={o.id}
                  order={o}
                  now={now}
                  station={station}
                  canPrep={canPrep}
                  canServe={canServe}
                  warnMin={settings.kitchen_warn_min}
                  lateMin={settings.kitchen_late_min}
                  stationName={nameOf}
                  fresh={!!fresh[o.id] && now - fresh[o.id] < FRESH_MS}
                  onUpdateStatus={(id, to) => act(() => updateStatus(id, to))}
                  onToggleItem={(id, item, done) => act(() => toggleItem(id, item, done))}
                  onUndo={onUndo}
                />
              ))}
              {c.list.length === 0 && (
                <p className="mt-10 text-center text-[15px] font-semibold text-kitchen-faint">
                  {!loaded ? "Po ngarkohet…" : c.status === "pending" ? "S'ka porosi të reja" : "Bosh"}
                </p>
              )}
              {c.status === "pending" && later.length > 0 && (
                <Later orders={later} station={station} canPrep={canPrep} onStart={(id) => act(() => updateStatus(id, "preparing"))} />
              )}
            </div>
          </section>
        ))}
        <AllDay
          orders={all.filter((o) => o.status === "pending" || o.status === "preparing")}
          station={station}
          menu={menu}
          canSoldOut={canSoldOut}
          onMenu={(id, available) =>
            setMenu((m) => m.map((r) => (r.id === id ? { ...r, available, sold_out_at: available ? null : new Date().toISOString() } : r)))
          }
        />
      </main>

      {recallOpen && <Recall orders={completed} canPrep={canPrep} canServe={canServe} onClose={() => setRecallOpen(false)} />}
      <StaffToast />
    </div>
  );
}

/* ------------------------------------------------------------------ scheduled for later */

/** Hotel orders not due yet; each moves up to a normal ticket (with the chime) when it is time. */
export function Later({ orders, station, canPrep, onStart }: { orders: Order[]; station: string; canPrep: boolean; onStart: (id: string) => void }) {
  return (
    <section aria-label="Më vonë" className="mt-auto flex flex-col gap-2 border-t border-kitchen-line pt-3">
      <h3 className="px-1 text-sm font-semibold text-kitchen-muted">Më vonë ({orders.length})</h3>
      <ul className="flex flex-col gap-2">
        {orders.map((o) => (
          <li key={o.id} className="flex items-center gap-3 rounded-[16px] bg-kitchen-card/60 px-3 py-2">
            <span className="flex flex-none flex-col">
              <b className="text-[17px] tabular-nums">{hhmm(o.deliver_at!)}</b>
              <span className="text-xs text-kitchen-muted">{dayLabel(o.deliver_at!)}</span>
            </span>
            <span className="min-w-0 flex-1 text-[14px]">
              <b>T{o.table_number ?? "–"}</b> · {visibleItems(o, station).map((i) => `${i.quantity}× ${i.name ?? ""}`).join(", ")}
            </span>
            {canPrep && (
              <button onClick={() => onStart(o.id)} aria-label={`Fillo tani T${o.table_number ?? ""}`} className="h-11 flex-none rounded-full bg-kitchen-raised px-4 text-sm font-bold">
                Fillo
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ header */

function KitchenHeader({
  restaurant,
  stations,
  station,
  setStation,
  count,
  recallCount,
  onRecall,
  conn,
  homeLink,
}: {
  restaurant: string;
  stations: Station[];
  station: string;
  setStation: (s: string) => void;
  count: (s: string) => number;
  recallCount: number;
  onRecall: () => void;
  conn: ReturnType<typeof useKdsStore.getState>["conn"];
  homeLink: string | null;
}) {
  const now = useClock();
  const navigate = useNavigate();
  const slug = useSlug();
  const pills = [{ code: "all", name: "Të gjitha" }, ...stations];
  return (
    <header className="flex flex-none flex-wrap items-center gap-3 border-b border-kitchen-line px-4 py-3 lg:flex-nowrap">
      <div className="flex flex-none items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-kitchen-ink text-kitchen-bg" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M6 13.9A5 5 0 1 1 8 5a5 5 0 0 1 8 0 5 5 0 1 1 2 8.9V20H6z" />
          </svg>
        </span>
        <span className="flex flex-col leading-tight">
          <span className="font-serif text-[22px] font-medium tracking-[-0.01em]">Kuzhina</span>
          <span className="text-sm text-kitchen-muted">{restaurant}</span>
        </span>
      </div>
      <div role="group" aria-label="Stacioni" className="scroll-thin order-last flex w-full gap-1.5 overflow-x-auto lg:order-none lg:ml-4 lg:w-auto">
        {pills.map((s) => {
          const on = station === s.code;
          return (
            <button
              key={s.code}
              aria-pressed={on}
              onClick={() => setStation(s.code)}
              className={`flex h-11 flex-none items-center gap-2 rounded-full px-4 text-[15px] font-bold ${on ? "bg-kitchen-ink text-kitchen-bg" : "bg-kitchen-raised text-kitchen-ink"}`}
            >
              {s.name}
              <span className={`rounded-full px-2 text-sm tabular-nums ${on ? "bg-kitchen-bg text-kitchen-ink" : "bg-kitchen-bg/60"}`}>{count(s.code)}</span>
            </button>
          );
        })}
      </div>
      <div className="flex-1" />
      <button onClick={onRecall} className="h-11 flex-none rounded-full border border-kitchen-line px-4 text-[15px] font-bold">
        Rikthe ({recallCount})
      </button>
      <span className="hidden flex-none text-2xl font-semibold tabular-nums text-kitchen-muted md:inline">{clock(now)}</span>
      <LivePill conn={conn} dark />
      {homeLink && (
        <Link to={homeLink} className="h-11 flex-none rounded-full px-4 pt-2.5 text-sm font-semibold text-kitchen-muted hover:bg-kitchen-raised">
          Mbrapa
        </Link>
      )}
      <button
        onClick={() => {
          const device = isDevice();
          logout();
          navigate(device ? tenantPath(slug, "pair") : "/login");
        }}
        className="h-11 flex-none rounded-full px-4 text-sm font-semibold text-kitchen-muted hover:bg-kitchen-raised"
      >
        Dil
      </button>
    </header>
  );
}

/* ------------------------------------------------------------------ all-day panel */

export function allDayCounts(orders: Order[], station: string) {
  const counts = new Map<string, { id: string; name: string; qty: number }>();
  for (const o of orders)
    for (const i of visibleItems(o, station)) {
      if (i.done_at) continue;
      const row = counts.get(i.menu_item_id) ?? { id: i.menu_item_id, name: i.name ?? i.menu_item_id, qty: 0 };
      row.qty += i.quantity;
      counts.set(i.menu_item_id, row);
    }
  return [...counts.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

function AllDay({
  orders,
  station,
  menu,
  canSoldOut,
  onMenu,
}: {
  orders: Order[];
  station: string;
  menu: MenuRow[];
  canSoldOut: boolean;
  onMenu: (id: string, available: boolean) => void;
}) {
  const rows = allDayCounts(orders, station);
  const soldOut = menu.filter((m) => !m.available && (station === "all" || m.station === station));
  const setAvailable = (id: string, available: boolean, name: string) =>
    void attempt(async () => {
      await api.put(`/menu/items/${id}/availability`, { available });
      onMenu(id, available);
    }, available ? `${name} ka sërish` : `${name}: mbaroi – u hoq nga menyja e mysafirëve`);

  return (
    <aside aria-label="Gjithë ditën" className="flex w-[290px] flex-none flex-col rounded-[24px] bg-kitchen-column">
      <h2 className="flex-none px-4 pt-3 font-serif text-xl font-medium tracking-[-0.01em]">Gjithë ditën</h2>
      <p className="flex-none px-4 pb-2 text-sm text-kitchen-muted">Sa duhen gatuar tani</p>
      <ul className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto px-2">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 border-b border-kitchen-line/60 px-2 py-2">
            <span className="w-9 flex-none text-right text-2xl font-bold tabular-nums text-kitchen-preparing">{r.qty}</span>
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{r.name}</span>
            {canSoldOut && menu.some((m) => m.id === r.id && m.available) && (
              <button
                onClick={() => setAvailable(r.id, false, r.name)}
                className="h-9 flex-none rounded-full border border-kitchen-line px-3 text-[13px] font-bold text-kitchen-muted"
              >
                Mbaroi?
              </button>
            )}
          </li>
        ))}
        {rows.length === 0 && <li className="px-2 py-6 text-center text-sm text-kitchen-faint">Asgjë për të gatuar</li>}
      </ul>
      <details className="flex-none border-t border-kitchen-line px-4 py-3">
        <summary className="cursor-pointer text-[15px] font-bold">Mbaroi sot · {soldOut.length}</summary>
        <ul className="mt-2 flex max-h-48 flex-col gap-1.5 overflow-y-auto">
          {soldOut.map((m) => (
            <li key={m.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-kitchen-ink/80">{m.name}</span>
              {m.sold_out_at && <span className="text-kitchen-faint">{hhmm(m.sold_out_at)}</span>}
              {canSoldOut && (
                <button onClick={() => setAvailable(m.id, true, m.name)} className="h-8 rounded-full bg-kitchen-raised px-3 font-bold">
                  Ka sërish
                </button>
              )}
            </li>
          ))}
          {soldOut.length === 0 && <li className="text-sm text-kitchen-faint">Asgjë s'ka mbaruar</li>}
        </ul>
      </details>
      {station !== "all" && <span className="px-4 pb-3 text-xs text-kitchen-faint">Vetëm ky stacion</span>}
    </aside>
  );
}

/* ------------------------------------------------------------------ recall drawer */

function Recall({ orders, canPrep, canServe, onClose }: { orders: Order[]; canPrep: boolean; canServe: boolean; onClose: () => void }) {
  const undo = useKdsStore((s) => s.undo);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Porositë e përfunduara"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md animate-slide-in flex-col bg-kitchen-column text-kitchen-ink"
      >
        <header className="flex flex-none items-center gap-3 border-b border-kitchen-line px-5 py-4">
          <span className="flex-1">
            <span className="block font-serif text-2xl font-medium">Rikthe</span>
            <span className="text-sm text-kitchen-muted">20 porositë e fundit të përfunduara</span>
          </span>
          <button onClick={onClose} className="h-11 rounded-full bg-kitchen-raised px-5 font-bold">
            Mbyll
          </button>
        </header>
        <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {orders.map((o) => {
            const back = o.status === "served" ? canServe : o.status === "ready" ? canPrep : false;
            return (
              <li key={o.id} className="flex items-center gap-3 border-b border-kitchen-line px-5 py-3">
                <span className="w-12 font-serif text-2xl font-medium">T{o.table_number ?? "–"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{o.items.map((i) => `${i.quantity}× ${i.name ?? ""}`).join(", ")}</span>
                  <span className="text-sm text-kitchen-muted">
                    {shortId(o.id)} · {o.status === "served" ? "U shërbye" : "Gati"} {hhmm(o.served_at ?? o.ready_at ?? o.updated_at)}
                  </span>
                </span>
                {back && (
                  <button
                    onClick={() => void attempt(() => undo(o.id), `T${o.table_number ?? ""} u rikthye`)}
                    className="h-11 flex-none rounded-full border border-kitchen-line px-4 text-sm font-bold"
                  >
                    {o.status === "served" ? "Kthe te gati" : "Kthe në përgatitje"}
                  </button>
                )}
              </li>
            );
          })}
          {orders.length === 0 && <li className="p-8 text-center text-kitchen-muted">Asnjë porosi e përfunduar ende</li>}
        </ul>
      </div>
    </div>
  );
}
