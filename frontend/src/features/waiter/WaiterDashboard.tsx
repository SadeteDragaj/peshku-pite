/* Waiter app. Phone: tabs (tables / notifications / my shift) with the most urgent thing on top.
 * Tablet: notifications | live table map by zone | table detail, side by side.
 * Everything comes from GET /waiter/floor and reloads on live events. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, logout } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { useStaffThemeRoot } from "../../lib/staffTheme";
import { ThemeToggle } from "../staff/chrome";
import { HOME_BY_ROLE, currentRole, currentUserId } from "../staff/StaffShell";
import {
  ErrorState,
  LivePill,
  ReconnectBar,
  Skeleton,
  StaffToast,
  TABLE_STATE,
  attempt,
  btn,
  buzz,
  can,
  chime,
  minutesSince,
  money,
  useLiveReload,
  useLoad,
  useMe,
  useNow,
} from "../staff/kit";
import type { FloorTable } from "../staff/types";
import { NOTICE_TEXT, byZone, isMine, notices, unseenCount, type Notice } from "./feed";
import TableDetail from "./TableDetail";
import type { WaiterBrief } from "./types";
import { useNotificationPermission } from "./useNotificationPermission";

type Tab = "tables" | "feed" | "shift";

interface DaySummary {
  revenue: number;
  orders: number;
  items_sold: number;
  tabs: number;
  served: number;
  table_numbers: number[];
}

const greeting = (h = new Date().getHours()) => (h < 12 ? "Mirëmëngjes" : h < 18 ? "Mirëdita" : "Mirëmbrëma");

export default function WaiterDashboard() {
  const me = useMe();
  const meId = me?.id ?? currentUserId();
  const slug = useSlug();
  const navigate = useNavigate();
  const floorState = useLoad<FloorTable[]>("/waiter/floor");
  const floor = useMemo(() => floorState.data ?? [], [floorState.data]);
  const conn = useLiveReload(floorState.reload, (e) => !!e.event && e.event !== "settings_changed");
  const now = useNow(30_000);
  useNotificationPermission();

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
  useStaffThemeRoot();

  const header = (
    <header className="flex flex-none flex-wrap items-center gap-3 border-b border-guest-line bg-tablio-card px-4 py-3">
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-serif tracking-[-0.015em] text-xl font-medium">
          {greeting()}
          {firstName && `, ${firstName}`}
        </h1>
        <p className="truncate text-sm text-guest-muted">{me?.restaurant.name}</p>
      </div>
      <div role="group" aria-label="Cilat tavolina" className="flex gap-1 rounded-xl bg-guest-chip p-1">
        {(
          [
            ["mine", `Të miat (${myTables.length})`],
            ["all", `Të gjitha (${floor.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setScope(k)}
            aria-pressed={effectiveScope === k}
            className={`h-9 rounded-lg px-3 text-sm font-semibold ${effectiveScope === k ? "bg-tablio-card shadow-sm" : "text-guest-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <LivePill conn={conn} />
      <nav className="hidden items-center gap-1 lg:flex">
        <button onClick={() => setTab(tab === "shift" ? "tables" : "shift")} className={`${btn.ghost} h-10 text-sm`} aria-pressed={tab === "shift"}>
          Turni im
        </button>
        <Link to={tenantPath(slug, "kitchen")} className={`${btn.ghost} h-10 text-sm`}>
          Kuzhina
        </Link>
        {role && role !== "waiter" && (
          <Link to={tenantPath(slug, HOME_BY_ROLE[role] ?? "manager")} className={`${btn.ghost} h-10 text-sm`}>
            Paneli
          </Link>
        )}
      </nav>
      <ThemeToggle />
      <button
        onClick={() => {
          logout();
          navigate("/login");
        }}
        className={`${btn.ghost} h-10 text-sm`}
      >
        Dil
      </button>
    </header>
  );

  if (!floorState.data) {
    return (
      <div className="flex h-dvh flex-col bg-guest-bg text-guest-ink">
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

  const map = <FloorMap tables={shown} all={effectiveScope === "all"} meId={meId} now={now} selectedId={selectedId} onSelect={setSelectedId} />;
  const feedList = <Feed list={feed} now={now} meId={meId} onOpen={setSelectedId} onChanged={floorState.reload} />;
  const shift = <Shift />;
  const hero = feed.find((n) => n.kind === "ready" && !n.takenBy && n.table.waiter_id === meId);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-guest-bg text-guest-ink">
      {header}
      <ReconnectBar conn={conn} />

      {/* Tablet / desktop: three panes */}
      <div className="hidden min-h-0 flex-1 gap-4 p-4 lg:grid lg:grid-cols-[320px_minmax(0,1fr)_400px]">
        <aside aria-label="Njoftimet" className="flex min-h-0 flex-col gap-2">
          <h2 className="flex items-center gap-2 font-serif tracking-[-0.015em] text-lg font-medium">
            Njoftimet {badge > 0 && <Badge n={badge} />}
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto">{tab === "shift" ? shift : feedList}</div>
        </aside>
        <main className="min-h-0 overflow-y-auto">{map}</main>
        <aside aria-label="Detajet e tavolinës" className="min-h-0 overflow-hidden rounded-xl border border-guest-line bg-tablio-card">
          {selected ? (
            <TableDetail table={selected} floor={floor} meId={meId} can={perms} onChanged={floorState.reload} onClose={() => setSelectedId(null)} />
          ) : (
            <p className="flex h-full items-center justify-center p-8 text-center text-guest-muted">Zgjidhni një tavolinë për të parë porositë dhe veprimet.</p>
          )}
        </aside>
      </div>

      {/* Phone: one pane at a time */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 lg:hidden">
        {tab === "tables" && (
          <div className="flex flex-col gap-3">
            {hero && (
              <div className="flex flex-col gap-3 rounded-xl bg-status-ready p-4 text-tablio-on">
                <button onClick={() => setSelectedId(hero.table.id)} className="text-left">
                  <span className="block font-serif tracking-[-0.015em] text-xl font-medium">Tavolina {hero.table.number} · ushqimi gati</span>
                  <span className="block text-sm opacity-90">{hero.detail}</span>
                </button>
                <button
                  className="h-12 rounded-xl bg-tablio-card font-semibold text-guest-ink"
                  onClick={() => void attempt(() => api.post(`/waiter/orders/${hero.ref}/pickup`, {})).then(() => floorState.reload())}
                >
                  E mora, po e çoj
                </button>
              </div>
            )}
            {map}
          </div>
        )}
        {tab === "feed" && feedList}
        {tab === "shift" && shift}
      </div>
      <nav aria-label="Seksionet" className="grid flex-none grid-cols-3 border-t border-guest-line bg-tablio-card lg:hidden">
        {(
          [
            ["tables", "Tavolinat"],
            ["feed", "Njoftimet"],
            ["shift", "Turni im"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? "page" : undefined} className={`relative flex h-16 flex-col items-center justify-center gap-1 text-sm font-semibold ${tab === k ? "text-guest-ink" : "text-guest-faint"}`}>
            <span className={`h-1 w-8 rounded-full ${tab === k ? "bg-tablio-olive" : "bg-transparent"}`} />
            <span className="flex items-center gap-1.5">
              {label}
              {k === "feed" && badge > 0 && <Badge n={badge} />}
            </span>
          </button>
        ))}
      </nav>

      {selected && (
        <div className="fixed inset-0 z-40 bg-tablio-card lg:hidden">
          <TableDetail table={selected} floor={floor} meId={meId} can={perms} onChanged={floorState.reload} onClose={() => setSelectedId(null)} />
        </div>
      )}
      <StaffToast />
    </div>
  );
}

function Badge({ n }: { n: number }) {
  return (
    <span aria-label={`${n} të reja`} className="flex h-6 min-w-6 items-center justify-center rounded-full bg-status-alert px-1.5 text-xs font-semibold text-tablio-on">
      {n}
    </span>
  );
}

/* ------------------------------------------------------------------ map */

function FloorMap({
  tables,
  all,
  meId,
  now,
  selectedId,
  onSelect,
}: {
  tables: FloorTable[];
  all: boolean;
  meId: string | null;
  now: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!tables.length)
    return (
      <p className="rounded-xl border border-dashed border-guest-line p-8 text-center text-guest-muted">
        Nuk keni tavolina të caktuara. Shihni “Të gjitha”, ose kërkojini menaxherit t'ju caktojë.
      </p>
    );
  return (
    <div className="flex flex-col gap-4">
      {byZone(tables).map((z) => (
        <section key={z.name} aria-label={z.name}>
          <h2 className="mb-2 font-serif tracking-[-0.015em] text-lg font-medium">{z.name}</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
            {z.tables.map((t) => {
              const st = TABLE_STATE[t.state];
              const others = all && t.waiter_id && t.waiter_id !== meId;
              return (
                <button
                  key={t.id}
                  onClick={() => onSelect(t.id)}
                  aria-label={`Tavolina ${t.number}: ${st.label}`}
                  className={`flex h-28 flex-col justify-between rounded-xl p-3 text-left ${st.tile} ${others ? "opacity-55" : ""} ${
                    selectedId === t.id ? "outline outline-[3px] outline-offset-2 outline-guest-ink" : ""
                  }`}
                >
                  <span className="flex items-start justify-between gap-1">
                    <span className="font-serif tracking-[-0.015em] text-3xl font-medium leading-none">{t.number}</span>
                    {t.waiter_initials && (
                      <span title={t.waiter_name} className="rounded-full bg-black/10 px-2 py-0.5 text-xs font-semibold">
                        {t.waiter_initials}
                      </span>
                    )}
                  </span>
                  <span className="flex items-end justify-between gap-1">
                    <span className="text-[13px] font-semibold leading-tight">{st.label}</span>
                    <span className="text-xs font-semibold opacity-80">
                      {t.since && t.state !== "free" ? `${minutesSince(t.since, now)}′` : ""}
                      {t.total > 0 && ` · ${money(t.total)}`}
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

const KIND_CHIP: Record<string, string> = {
  ready: "bg-status-ready text-tablio-on",
  waiter: "bg-status-alert text-tablio-on",
  water: "bg-status-alert text-tablio-on",
  bill: "bg-status-bill text-tablio-on",
};

function Feed({ list, now, meId, onOpen, onChanged }: { list: Notice[]; now: number; meId: string | null; onOpen: (id: string) => void; onChanged: () => void }) {
  const fresh = list.filter((n) => !n.takenBy);
  const taken = list.filter((n) => n.takenBy);
  if (!list.length) return <p className="rounded-xl bg-tablio-card p-6 text-center text-guest-muted">Asgjë në pritje. 👌</p>;
  const run = (fn: () => Promise<unknown>, ok?: string) => void attempt(fn, ok).then(onChanged);
  const card = (n: Notice) => {
    const mineTaken = n.takenById === meId;
    return (
      <li key={n.id} className={`flex flex-col gap-2.5 rounded-xl bg-tablio-card p-3 ${n.takenBy ? "opacity-75" : "shadow-sm"}`}>
        <button onClick={() => onOpen(n.table.id)} className="flex items-center gap-3 text-left">
          <span className={`flex h-11 w-11 flex-none items-center justify-center rounded-xl font-serif tracking-[-0.015em] text-lg font-medium ${KIND_CHIP[n.kind]}`}>{n.table.number}</span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">
              {NOTICE_TEXT[n.kind]}
              {n.detail && n.kind === "bill" && <span className="font-normal text-guest-muted"> · {n.detail}</span>}
            </span>
            {n.kind === "ready" && <span className="block truncate text-sm text-guest-muted">{n.detail}</span>}
            {n.takenBy && <span className="block text-sm text-guest-muted">{mineTaken ? "E more ju" : `E mori ${n.takenBy}`}</span>}
          </span>
          <span className="text-sm font-semibold text-guest-muted">{minutesSince(n.at, now)}′</span>
        </button>
        <div className="flex gap-2">
          {!n.takenBy && (
            <button
              className={`${btn.primary} h-11 flex-1 text-sm`}
              onClick={() => run(() => api.post(n.kind === "ready" ? `/waiter/orders/${n.ref}/pickup` : `/waiter/requests/${n.ref}/ack`, {}))}
            >
              {n.kind === "ready" ? "E mora, po e çoj" : "E mora"}
            </button>
          )}
          <button
            className={`${btn.outline} h-11 flex-1 text-sm`}
            onClick={() =>
              run(
                () => api.post(n.kind === "ready" ? `/waiter/orders/${n.ref}/close` : `/waiter/requests/${n.ref}/done`, n.kind === "ready" ? { void: false } : {}),
                n.kind === "ready" ? "U shënua e shërbyer" : undefined,
              )
            }
          >
            {n.kind === "ready" ? "U shërbye" : "U krye"}
          </button>
        </div>
      </li>
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">{fresh.map(card)}</ul>
      {taken.length > 0 && (
        <>
          <h3 className="mt-2 text-xs font-semibold uppercase tracking-wider text-guest-faint">Të marra</h3>
          <ul className="flex flex-col gap-2">{taken.map(card)}</ul>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ my shift */

function Shift() {
  const s = useLoad<DaySummary>("/waiter/me/summary");
  if (s.forbidden) return <p className="rounded-xl bg-tablio-card p-6 text-center text-guest-muted">Përmbledhja e turnit është për kamarierët.</p>;
  if (!s.data) return s.error ? <ErrorState text={s.error} onRetry={() => void s.reload()} /> : <Skeleton rows={2} />;
  const d = s.data;
  const facts: [string, string][] = [
    ["Shitje", money(d.revenue)],
    ["Porosi", String(d.orders)],
    ["Artikuj", String(d.items_sold)],
    ["Tavolina të shërbyera", String(d.tabs)],
  ];
  return (
    <section aria-label="Turni im" className="flex flex-col gap-3 rounded-xl bg-tablio-card p-4">
      <h2 className="font-serif tracking-[-0.015em] text-lg font-medium">Turni im sot</h2>
      <dl className="grid grid-cols-2 gap-2">
        {facts.map(([k, v]) => (
          <div key={k} className="rounded-xl bg-guest-bg p-3">
            <dt className="text-xs font-semibold text-guest-muted">{k}</dt>
            <dd className="font-serif tracking-[-0.015em] text-xl font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-guest-muted">
        Tavolinat tuaja: {d.table_numbers.length ? d.table_numbers.map((n) => `T${n}`).join(", ") : "asnjë e caktuar"}
      </p>
      <button onClick={() => void s.reload()} className={`${btn.outline} h-10 text-sm`}>
        Rifresko
      </button>
    </section>
  );
}
