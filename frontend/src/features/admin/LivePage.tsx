/* Manager's live dashboard: four KPIs (open tables, active orders, ticket time, revenue vs last
 * week with a sparkline), the floor mini-map, "Kërkon vëmendje" (late tickets, unanswered calls,
 * sold-out dishes – one click each), kitchen by station, staff on shift and quick actions. */

import { useMemo, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import type { Category } from "../tablet/types";
import {
  SQ_WEEKDAYS,
  sqDay,
  Avatar,
  Card,
  Empty,
  ErrorState,
  LivePill,
  Skeleton,
  TABLE_STATE,
  Toggle,
  attempt,
  btn,
  can,
  hhmm,
  input,
  minutesSince,
  money,
  useLiveReload,
  useLoad,
  useMe,
  useNow,
} from "../staff/kit";
import type { FloorTable, LiveBoard, SeriesPoint } from "../staff/types";
import { ICON, Icon } from "../staff/chrome";
import { CountUp } from "../staff/live";
import { Page } from "./AdminShell";
import { minutes } from "./ReportsPage";

const ROLE = { owner: "Pronar", manager: "Menaxher", waiter: "Kamarier", kitchen: "Kuzhinë" } as Record<string, string>;

/** "▲ 9% nga e shtuna e kaluar" – null when there is nothing to compare with. */
export function change(now: number, before: number): { pct: number; up: boolean } | null {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { pct: Math.abs(pct), up: pct >= 0 };
}

const minSec = minutes;

export default function LivePage() {
  const me = useMe();
  const slug = useSlug();
  const tenant = useTenant();
  const board = useLoad<LiveBoard>("/manager/live");
  const floor = useLoad<FloorTable[]>("/waiter/floor");
  const canSoldOut = can(me, "toggle_sold_out");
  const menu = useLoad<Category[]>(canSoldOut ? `/guest/${encodeURIComponent(slug)}/menu` : null);
  const reload = () => {
    void board.reload();
    void floor.reload();
    if (canSoldOut) void menu.reload();
  };
  const conn = useLiveReload(reload, (e) => !!e.event && e.event !== "settings_changed");
  const now = useNow(30_000);
  const [modal, setModal] = useState<null | "soldout" | "reassign" | "pause">(null);

  const b = board.data;
  const weekday = SQ_WEEKDAYS[new Date().getDay()];
  const lateMin = tenant.settings.kitchen_late_min;
  const waitersOn = b?.staff.filter((s) => s.online && s.role === "waiter").length ?? 0;
  const kitchenOn = b?.staff.filter((s) => s.online && s.role === "kitchen").length ?? 0;
  const attention = useMemo(
    () => (b ? needsAttention(b, floor.data ?? [], (menu.data ?? []).flatMap((c) => c.items), lateMin) : []),
    [b, floor.data, menu.data, lateMin],
  );
  const run = (fn: () => Promise<unknown>, ok: string) => void attempt(fn, ok).then(reload);
  const act = (a: Attention) => {
    if (a.kind === "call") run(() => api.post(`/waiter/requests/${a.ref}/ack`, {}), `T${a.table}: e more ju`);
    else if (a.kind === "late") run(() => api.patch(`/orders/${a.ref}/status`, { status: a.next }), `T${a.table}: ${a.next === "ready" ? "gati" : "në përgatitje"}`);
    else run(() => api.put(`/menu/items/${a.ref}/availability`, { available: true }), `${a.title} ka sërish`);
  };
  const closure = b?.latest_closure;

  return (
    <Page
      title="Salla live"
      sub={
        <>
          {sqDay(new Date())}
          {b && ` · ${waitersOn} kamarierë dhe ${kitchenOn} në kuzhinë në turn`}
          {closure && (
            <span className="hidden md:inline">
              {" · "}Së fundi: T{closure.table_number ?? "?"} pagoi {money(closure.total)}
              {closure.payment_method && ` me ${closure.payment_method === "card" ? "kartë" : "para"}`} ({hhmm(closure.closed_at)})
            </span>
          )}
        </>
      }
      badge={<LivePill conn={conn} />}
    >
      {board.forbidden ? (
        <ErrorState text="Roli juaj nuk i sheh shifrat e ditës." />
      ) : !b ? (
        board.error ? <ErrorState text={board.error} onRetry={reload} /> : <Skeleton rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="kpi-strip">
            <Kpi
              label="Tavolina të hapura"
              value={
                <>
                  <CountUp value={b.tables_busy} />
                  <span className="text-tablio-faint"> / {b.tables_total}</span>
                </>
              }
              foot={[b.tables_waiting_food && `${b.tables_waiting_food} presin ushqimin`, b.open_calls && `${b.open_calls} thirrje`].filter(Boolean).join(" · ") || "asnjë në pritje"}
              warn={b.tables_waiting_food > 0 || b.open_calls > 0}
            />
            <Kpi label="Porosi aktive" value={<CountUp value={b.active_orders} />} foot={`${b.today.orders} sot · mesatarja ${money(b.today.avg_order)}`} />
            <Kpi
              label="Koha mesatare e biletës"
              value={minSec(b.today.kitchen_min)}
              foot={`objektivi ${b.ticket_target_min} min`}
              meter={b.today.kitchen_min === null ? null : Math.min(1, b.today.kitchen_min / b.ticket_target_min)}
            />
            <Kpi
              label="Të ardhurat sot"
              value={<CountUp value={b.today.revenue} format={money} />}
              delta={change(b.today.revenue, b.last_week.revenue)}
              versus={`nga ${weekday} e kaluar`}
              chart={<Sparkline points={b.hourly} />}
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex min-w-0 flex-col gap-4">
              <Card title="Salla" aside={<FloorLegend />}>
                <MiniMap tables={floor.data} now={now} lateMin={lateMin} />
              </Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Kuzhina sipas stacionit" aside={<span className="text-xs text-tablio-faint">ora e fundit</span>}>
                  <StationBars stations={b.stations} target={b.ticket_target_min} late={lateMin} />
                </Card>
                <Card title="Stafi në turn">
                  <StaffList staff={b.staff} now={now} />
                </Card>
              </div>
              <Card title="Sot vs. java e kaluar" aside={<span className="text-xs text-tablio-faint">të ardhurat sipas orës</span>}>
                <HourBars points={b.hourly} />
              </Card>
            </div>

            <aside className="flex flex-col gap-4">
              <section aria-label="Kërkon vëmendje" className="animate-enter rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4 md:p-5">
                <header className="mb-3 flex items-center gap-2">
                  <h2 className="font-serif text-lg font-medium tracking-[-0.015em] md:text-xl">Kërkon vëmendje</h2>
                  {attention.length > 0 && (
                    <span className="flex h-6 min-w-6 animate-bump items-center justify-center rounded-full bg-status-alert px-1.5 text-xs font-bold text-tablio-on" key={attention.length}>
                      {attention.length}
                    </span>
                  )}
                </header>
                {attention.length === 0 ? (
                  <div className="flex flex-col items-center gap-1.5 py-6 text-center">
                    <Icon d={ICON.check} size={24} className="text-status-ready" />
                    <p className="font-semibold">Gjithçka në rregull</p>
                    <p className="text-sm text-tablio-muted">Biletat e vonuara, thirrjet pa përgjigje dhe pjatat që mbaruan shfaqen këtu.</p>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-2" data-testid="attention">
                    {attention.map((a) => (
                      <li key={a.id} className="flex animate-enter items-center gap-3 rounded-[14px] bg-tablio-bg/70 p-3">
                        <span className={`h-9 w-1 flex-none rounded-full ${ATTN_BAR[a.kind]}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold">{a.title}</span>
                          <span className="block truncate text-xs text-tablio-muted">{a.detail}</span>
                        </span>
                        <button onClick={() => act(a)} className="h-9 flex-none rounded-full bg-tablio-ink px-3.5 text-[13px] font-semibold text-tablio-card transition-transform active:scale-95">
                          {a.action}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-label="Veprime të shpejta" className="animate-enter rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4 md:p-5">
                <h2 className="label-caps mb-3 text-tablio-faint">Veprime të shpejta</h2>
                <div className="flex flex-col gap-2">
                  {can(me, "pause_ordering") && (
                    <QuickAction
                      icon="M10 5v14M14 5v14"
                      label={tenant.settings.ordering_paused ? "Porositë janë të ndaluara" : "Ndalo porositë"}
                      hint={tenant.settings.ordering_paused ? "Prekni për t'i rihapur" : "Gjithë restoranti ose një tavolinë"}
                      tone={tenant.settings.ordering_paused ? "alert" : "plain"}
                      onClick={() => setModal("pause")}
                    />
                  )}
                  {canSoldOut && <QuickAction icon={ICON.menu} label="Shëno “mbaroi”" hint="Hiqet menjëherë nga menyja" onClick={() => setModal("soldout")} />}
                  {can(me, "reassign_tables") && <QuickAction icon={ICON.move} label="Rishpërndaj tavolinat" hint="Kamarieri i ri merr njoftimet" onClick={() => setModal("reassign")} />}
                </div>
              </section>
            </aside>
          </div>
        </>
      )}

      {modal === "soldout" && <SoldOutModal onClose={() => setModal(null)} onChanged={reload} />}
      {modal === "reassign" && b && <ReassignModal tables={floor.data ?? []} staff={b.staff} onClose={() => setModal(null)} onDone={reload} />}
      {modal === "pause" && <PauseModal tables={floor.data ?? []} onClose={() => setModal(null)} onDone={reload} />}
    </Page>
  );
}

/* ------------------------------------------------------------------ needs attention */

export interface Attention {
  id: string;
  kind: "call" | "late" | "soldout";
  title: string;
  detail: string;
  action: string;
  ref: string;
  table?: number;
  next?: "preparing" | "ready";
  at: number;
}

const ATTN_BAR: Record<Attention["kind"], string> = { call: "bg-status-alert", late: "bg-status-preparing", soldout: "bg-tablio-line-strong" };
const CALL_TEXT: Record<string, string> = { waiter: "thërret kamarierin", water: "kërkon ujë", bill: "kërkon llogarinë" };

/** Guests nobody answered, tickets past the red threshold, dishes marked sold out – each with one action. */
export function needsAttention(b: LiveBoard, floor: FloorTable[], items: { id: string; name: string; available: boolean }[], lateMin: number, now = Date.now()): Attention[] {
  const calls: Attention[] = floor.flatMap((t) =>
    t.requests
      .filter((r) => !r.acknowledged_by)
      .map((r) => ({
        id: `c-${r.id}`,
        kind: "call" as const,
        title: `T${t.number} ${CALL_TEXT[r.kind] ?? "ka nevojë"}`,
        detail: `${minutesSince(r.created_at, now)} min pa përgjigje${t.waiter_name ? ` · ${t.waiter_name}` : ""}`,
        action: "E mora",
        ref: r.id,
        table: t.number,
        at: new Date(r.created_at).getTime(),
      })),
  );
  const late: Attention[] = b.longest_waiting
    .filter((w) => w.minutes >= lateMin && (w.status === "pending" || w.status === "preparing"))
    .map((w) => ({
      id: `l-${w.order_id}`,
      kind: "late" as const,
      title: `T${w.table_number ?? "?"} pret ${Math.floor(w.minutes)} min`,
      detail: w.summary,
      action: w.status === "pending" ? "Fillo" : "Gati",
      ref: w.order_id,
      table: w.table_number ?? undefined,
      next: w.status === "pending" ? ("preparing" as const) : ("ready" as const),
      at: now - w.minutes * 60000,
    }));
  const soldOut: Attention[] = items
    .filter((i) => !i.available)
    .map((i) => ({ id: `s-${i.id}`, kind: "soldout" as const, title: i.name, detail: "Mbaroi – nuk shfaqet te mysafirët", action: "Rikthe", ref: i.id, at: Infinity }));
  return [...calls.sort((x, y) => x.at - y.at), ...late.sort((x, y) => x.at - y.at), ...soldOut];
}

function QuickAction({ icon, label, hint, onClick, tone = "plain" }: { icon: string; label: string; hint: string; onClick: () => void; tone?: "plain" | "alert" }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-3 rounded-[14px] p-3 text-left transition-colors duration-200 ${tone === "alert" ? "bg-status-alert-tint text-status-alert-deep" : "bg-tablio-bg/70 hover:bg-tablio-chip"}`}
    >
      <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-full ${tone === "alert" ? "bg-status-alert text-tablio-on" : "bg-tablio-card text-tablio-ink shadow-soft"}`}>
        <Icon d={icon} size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{label}</span>
        <span className={`block text-xs ${tone === "alert" ? "" : "text-tablio-muted"}`}>{hint}</span>
      </span>
      <span className="text-tablio-faint">›</span>
    </button>
  );
}

/* ------------------------------------------------------------------ KPI strip */

function Kpi({
  label,
  value,
  foot,
  delta,
  versus,
  meter,
  warn,
  chart,
}: {
  label: string;
  value: ReactNode;
  foot?: string;
  delta?: { pct: number; up: boolean } | null;
  versus?: string;
  meter?: number | null;
  warn?: boolean;
  chart?: ReactNode;
}) {
  return (
    <section aria-label={label} className="flex animate-enter flex-col gap-2 rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4 md:p-5">
      <h2 className="label-caps text-tablio-faint">{label}</h2>
      <div className="flex items-end justify-between gap-2">
        <p className="whitespace-nowrap font-serif text-[30px] font-medium leading-none tracking-[-0.03em] tabular-nums md:text-[38px] xl:text-[44px]">{value}</p>
        {chart}
      </div>
      {meter !== undefined && meter !== null && (
        <div className="mt-1 h-1.5 rounded-full bg-tablio-chip" role="meter" aria-valuenow={Math.round(meter * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
          <div className={`h-full rounded-full transition-[width] duration-700 ease-silk ${meter >= 1 ? "bg-status-alert" : "bg-status-ready"}`} style={{ width: `${meter * 100}%` }} />
        </div>
      )}
      {delta !== undefined && delta !== null && (
        <p className={`text-sm font-semibold ${delta.up ? "text-status-ready-deep" : "text-status-alert-deep"}`}>
          {delta.up ? "▲" : "▼"} {delta.pct}% {versus}
        </p>
      )}
      {foot && <p className={`text-sm ${warn ? "font-semibold text-status-preparing-deep" : "text-tablio-muted"}`}>{foot}</p>}
    </section>
  );
}

/** Today's revenue so far (olive) against the same weekday last week (dashed), hour by hour. */
export function Sparkline({ points, w = 112, h = 40 }: { points: SeriesPoint[]; w?: number; h?: number }) {
  if (points.length < 2) return null;
  const cum = (key: "revenue" | "compare") => points.reduce<number[]>((acc, p) => [...acc, (acc[acc.length - 1] ?? 0) + (p[key] ?? 0)], []);
  const today = cum("revenue");
  const last = cum("compare");
  const nowHour = new Date().getHours();
  const upto = Math.max(0, points.findIndex((p) => Number(p.label) > nowHour));
  const shown = upto > 0 ? today.slice(0, upto) : today;
  const max = Math.max(1, ...today, ...last);
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => h - 3 - (v / max) * (h - 6);
  const line = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Të ardhurat e sotme kundrejt javës së kaluar" preserveAspectRatio="none" className="h-10 w-[112px] min-w-[48px] shrink overflow-visible" data-testid="sparkline">
      <path d={line(last)} fill="none" stroke="rgb(var(--t-line-strong))" strokeWidth="1.5" strokeDasharray="3 3" />
      <path d={`${line(shown)} L${x(shown.length - 1).toFixed(1)},${h} L0,${h} Z`} fill="rgb(var(--t-olive) / .12)" />
      <path d={line(shown)} fill="none" stroke="rgb(var(--t-olive))" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(shown.length - 1)} cy={y(shown[shown.length - 1])} r="3" fill="rgb(var(--t-olive))" />
    </svg>
  );
}

/* ------------------------------------------------------------------ floor mini-map */

const MINI: Record<string, string> = {
  free: "bg-tablio-bg text-tablio-faint border border-tablio-line/70",
  seated: "bg-tablio-chip text-tablio-ink",
  ordering: "bg-status-new-tint text-status-new-deep ring-1 ring-status-new/50",
  waiting: "bg-status-preparing-tint text-status-preparing-deep ring-1 ring-status-preparing/50",
  ready: "bg-status-ready text-tablio-on shadow-[0_6px_18px_-6px_rgb(var(--t-s-ready)/.8)]",
  bill: "bg-status-bill text-tablio-on shadow-[0_6px_18px_-6px_rgb(var(--t-s-bill)/.8)]",
  calling: "bg-status-alert text-tablio-on shadow-[0_6px_18px_-6px_rgb(var(--t-s-alert)/.9)] animate-pulse",
  late: "bg-status-alert-tint text-status-alert-deep ring-2 ring-status-alert/70",
};

function FloorLegend() {
  const items: [string, string][] = [
    ["bg-status-new", "porosit"],
    ["bg-status-preparing", "pret"],
    ["bg-status-ready", "gati"],
    ["bg-status-bill", "llogaria"],
    ["bg-status-alert", "thërret / vonë"],
  ];
  return (
    <span className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tablio-muted md:flex">
      {items.map(([c, l]) => (
        <span key={l} className="flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${c}`} />
          {l}
        </span>
      ))}
    </span>
  );
}

function MiniMap({ tables, now, lateMin }: { tables: FloorTable[] | null; now: number; lateMin: number }) {
  if (!tables) return <Skeleton rows={2} />;
  if (!tables.length) return <Empty title="S'ka tavolina" body="Shtojini te Tavolinat & QR." />;
  const zones = new Map<string, FloorTable[]>();
  for (const t of [...tables].sort((a, b) => a.number - b.number)) zones.set(t.zone_name || "Salla", [...(zones.get(t.zone_name || "Salla") ?? []), t]);
  return (
    <div className="flex flex-col gap-4" data-testid="mini-map">
      {[...zones].map(([zone, ts]) => (
        <div key={zone}>
          {zones.size > 1 && <p className="label-caps mb-2 text-tablio-faint">{zone}</p>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2">
            {ts.map((t) => {
              const late = t.state === "waiting" && t.since && minutesSince(t.since, now) >= lateMin;
              const key = late ? "late" : t.state;
              const mins = t.since && t.state !== "free" ? minutesSince(t.since, now) : null;
              const label = `T${t.number}: ${late ? "vonohet" : TABLE_STATE[t.state].label}${mins !== null ? `, ${mins} min` : ""}${t.waiter_name ? ` · ${t.waiter_name}` : ""}`;
              return (
                <div key={t.id} title={label} aria-label={label} role="img" data-state={key} className={`flex h-16 flex-col items-center justify-center rounded-[12px] transition-colors duration-500 ${MINI[key]}`}>
                  <span className="font-serif text-xl font-medium leading-none">{t.number}</span>
                  <span className="mt-1 text-[10px] font-semibold opacity-80">{t.state === "free" ? "" : mins !== null ? `${mins}′` : t.waiter_initials}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ kitchen and staff */

export function StationBars({ stations, target, late }: { stations: LiveBoard["stations"]; target: number; late: number }) {
  if (!stations.length) return <Empty title="S'ka stacione" />;
  const scale = Math.max(late * 1.2, target * 1.5, ...stations.map((s) => s.avg_min ?? 0));
  return (
    <ul className="flex flex-col gap-4" aria-label="Koha mesatare sipas stacionit">
      {stations.map((s) => {
        const v = s.avg_min ?? 0;
        const tone = s.avg_min === null ? "bg-tablio-line-strong" : v <= target ? "bg-status-ready" : v <= late ? "bg-status-preparing" : "bg-status-alert";
        return (
          <li key={s.code}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
              <span className="font-semibold">{s.name}</span>
              <span className="tabular-nums text-tablio-muted">
                {s.avg_min === null ? "–" : `${s.avg_min.toFixed(1).replace(".", ",")} min`} · {s.queue} në radhë
              </span>
            </div>
            <div className="relative h-2.5 rounded-full bg-tablio-chip" role="meter" aria-label={`${s.name}: ${s.avg_min ?? 0} min`} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={Math.round(scale)}>
              <div className={`h-full rounded-full transition-[width] duration-700 ease-silk ${tone}`} style={{ width: `${Math.min(100, (v / scale) * 100)}%` }} />
              <span className="absolute -top-1 h-[18px] w-px bg-tablio-ink/50" style={{ left: `${(target / scale) * 100}%` }} title={`objektivi ${target} min`} />
            </div>
          </li>
        );
      })}
      <li className="flex items-center gap-1.5 text-xs text-tablio-faint">
        <span className="h-3 w-px bg-tablio-ink/50" /> objektivi {target} min
      </li>
    </ul>
  );
}

function StaffList({ staff, now }: { staff: LiveBoard["staff"]; now: number }) {
  if (!staff.length) return <Empty title="Asnjë anëtar stafi" body="Shtoni stafin te Stafi." />;
  const sorted = [...staff].sort((a, b) => Number(b.online) - Number(a.online));
  return (
    <ul className="flex flex-col gap-3">
      {sorted.map((s) => (
        <li key={s.id} className={`flex items-center gap-3 ${s.online ? "" : "opacity-60"}`}>
          <span className="relative">
            <Avatar name={s.name} size={38} />
            <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-tablio-card ${s.online ? "bg-status-ready" : "bg-tablio-line-strong"}`} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{s.name}</span>
            <span className="block truncate text-xs text-tablio-muted">
              {ROLE[s.role] ?? s.role}
              {s.table_numbers.length > 0 && ` · ${s.table_numbers.map((n) => `T${n}`).join(", ")}`}
            </span>
          </span>
          <span className="flex-none text-xs text-tablio-faint">
            {s.online ? "aktiv tani" : s.last_seen_at ? minutesSince(s.last_seen_at, now) < 60 ? `${minutesSince(s.last_seen_at, now)} min më parë` : `parë në ${hhmm(s.last_seen_at)}` : "jo sot"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function HourBars({ points }: { points: SeriesPoint[] }) {
  const max = Math.max(1, ...points.flatMap((p) => [p.revenue, p.compare ?? 0]));
  const nowHour = new Date().getHours();
  if (!points.some((p) => p.revenue || p.compare)) return <p className="py-4 text-center text-tablio-muted">Ende pa shitje sot.</p>;
  return (
    <figure>
      <div className="flex h-36 items-end gap-1.5" role="img" aria-label="Të ardhurat sipas orës, sot dhe e njëjta ditë javën e kaluar">
        {points.map((p) => (
          <div key={p.label} className="flex h-full flex-1 flex-col justify-end" title={`${p.label}:00 · sot ${money(p.revenue)} · java e kaluar ${money(p.compare ?? 0)}`}>
            <div className="flex h-full items-end gap-0.5">
              <div className={`flex-1 rounded-t-[4px] transition-[height] duration-700 ease-silk ${Number(p.label) === nowHour ? "bg-tablio-olive" : "bg-tablio-ink/80"}`} style={{ height: `${(p.revenue / max) * 100}%` }} />
              <div className="flex-1 rounded-t-[4px] bg-tablio-line-strong" style={{ height: `${((p.compare ?? 0) / max) * 100}%` }} />
            </div>
            <span className="mt-1 text-center text-[11px] text-tablio-faint">{p.label}</span>
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex gap-4 text-xs text-tablio-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-tablio-ink/80" />
          Sot (€)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-tablio-line-strong" />
          Java e kaluar
        </span>
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ quick actions */

function Modal({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} className="flex max-h-[88vh] w-full animate-sheet-up flex-col overflow-hidden rounded-t-[28px] bg-tablio-card shadow-lift sm:max-w-xl sm:rounded-[20px]">
        <header className="flex flex-none items-start gap-3 border-b border-guest-line px-5 py-4">
          <span className="flex-1">
            <span className="block font-serif tracking-[-0.015em] text-xl font-medium">{title}</span>
            {sub && <span className="text-sm text-guest-muted">{sub}</span>}
          </span>
          <button onClick={onClose} className={`${btn.ghost} h-10`}>
            Mbyll
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

function SoldOutModal({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const slug = useSlug();
  const menu = useLoad<Category[]>(`/guest/${encodeURIComponent(slug)}/menu`);
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const all = (menu.data ?? []).flatMap((c) => c.items);
    const needle = q.trim().toLowerCase();
    return (needle ? all.filter((i) => i.name.toLowerCase().includes(needle)) : all).sort((a, b) => Number(a.available) - Number(b.available) || a.name.localeCompare(b.name));
  }, [menu.data, q]);
  const set = (id: string, name: string, available: boolean) =>
    void attempt(() => api.put(`/menu/items/${id}/availability`, { available }), available ? `${name} ka sërish` : `${name}: mbaroi`).then(() => {
      void menu.reload();
      onChanged?.();
    });
  return (
    <Modal title="Shëno “mbaroi”" sub="Hiqet menjëherë nga menyja e mysafirëve; kthehet me një prekje." onClose={onClose}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kërko pjatën…" aria-label="Kërko pjatën" className={input} />
      {!menu.data ? (
        menu.error ? <ErrorState text={menu.error} onRetry={() => void menu.reload()} /> : <Skeleton rows={4} className="mt-3" />
      ) : (
        <ul className="mt-3 flex flex-col">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 border-b border-guest-line py-2.5">
              <span className={`flex-1 font-semibold ${i.available ? "" : "text-guest-faint line-through"}`}>{i.name}</span>
              <Toggle on={i.available} label={`${i.name} në dispozicion`} onChange={(v) => set(i.id, i.name, v)} />
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ReassignModal({ tables, staff, onClose, onDone }: { tables: FloorTable[]; staff: LiveBoard["staff"]; onClose: () => void; onDone: () => void }) {
  const people = staff.filter((s) => s.role !== "kitchen");
  return (
    <Modal title="Rishpërndaj tavolinat" sub="Kamarieri i ri i sheh menjëherë njoftimet e tavolinës." onClose={onClose}>
      <ul className="flex flex-col">
        {[...tables].sort((a, b) => a.number - b.number).map((t) => (
          <li key={t.id} className="flex items-center gap-3 border-b border-guest-line py-2">
            <span className="w-12 font-serif tracking-[-0.015em] text-lg font-medium">T{t.number}</span>
            <span className="flex-1 text-sm text-guest-muted">{TABLE_STATE[t.state].label}</span>
            <select
              aria-label={`Kamarieri i T${t.number}`}
              value={t.waiter_id ?? ""}
              onChange={(e) =>
                void attempt(() => api.put(`/manager/tables/${t.id}/waiter`, { waiter_id: e.target.value || null }), `T${t.number} u caktua`).then(onDone)
              }
              className="h-10 rounded-xl border border-guest-line bg-tablio-card px-2 text-sm"
            >
              <option value="">Pa kamarier</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.online ? "" : " (jo në turn)"}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function PauseModal({ tables, onClose, onDone }: { tables: FloorTable[]; onClose: () => void; onDone: () => void }) {
  const tenant = useTenant();
  const paused = tenant.settings.ordering_paused;
  return (
    <Modal title="Ndalo porositë" sub="Mysafirët shohin menunë, por nuk mund të porosisin derisa t'i rihapni." onClose={onClose}>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-guest-muted">Gjithë restoranti</h3>
      <div className="mb-2 flex items-center gap-3 rounded-xl bg-guest-bg p-3">
        <span className="flex-1 font-semibold">Të gjitha tavolinat</span>
        <span className={`text-sm font-semibold ${paused ? "text-status-alert" : "text-guest-muted"}`}>{paused ? "Të ndaluara" : "Hapur"}</span>
        <Toggle
          on={!paused}
          label="Porositë në gjithë restorantin"
          onChange={(open) =>
            void attempt(
              () => api.put("/restaurant/ordering-paused", { paused: !open }),
              open ? "Porositë u rihapën" : "Porositë u ndaluan në gjithë restorantin",
            ).then(() => {
              void tenant.reload();
              onDone();
            })
          }
        />
      </div>
      <h3 className="mb-2 mt-4 text-sm font-semibold uppercase tracking-wider text-guest-muted">Tavolina</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[...tables].sort((a, b) => a.number - b.number).map((t) => (
          <div key={t.id} className={`flex items-center gap-2 rounded-xl border p-2.5 ${t.ordering_paused ? "border-status-alert bg-status-alert-tint" : "border-guest-line"}`}>
            <span className="flex-1 font-serif tracking-[-0.015em] font-medium">T{t.number}</span>
            <Toggle
              on={!t.ordering_paused}
              label={`Porositë në T${t.number}`}
              onChange={(open) => void attempt(() => api.put(`/manager/tables/${t.id}/pause`, { paused: !open })).then(onDone)}
            />
          </div>
        ))}
      </div>
    </Modal>
  );
}
