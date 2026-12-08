/* Manager's live floor: today vs the same weekday last week, tables right now, staff on shift,
 * longest-waiting orders, kitchen per station – and quick actions (sold out, reassign, pause). */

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
  Pill,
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
import { CountUp } from "../staff/live";
import { Page } from "./AdminShell";

const ROLE = { owner: "Pronar", manager: "Menaxher", waiter: "Kamarier", kitchen: "Kuzhinë" } as Record<string, string>;

/** "▲ 9% nga e shtuna e kaluar" – null when there is nothing to compare with. */
export function change(now: number, before: number): { pct: number; up: boolean } | null {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { pct: Math.abs(pct), up: pct >= 0 };
}

const minSec = (m: number | null) => {
  if (m === null) return "–";
  const s = Math.round(m * 60);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min`;
};

export default function LivePage() {
  const me = useMe();
  const board = useLoad<LiveBoard>("/manager/live");
  const floor = useLoad<FloorTable[]>("/waiter/floor");
  const reload = () => {
    void board.reload();
    void floor.reload();
  };
  const conn = useLiveReload(reload, (e) => !!e.event && e.event !== "settings_changed");
  const now = useNow(30_000);
  const [modal, setModal] = useState<null | "soldout" | "reassign" | "pause">(null);

  const b = board.data;
  const weekday = SQ_WEEKDAYS[new Date().getDay()];
  const waitersOn = b?.staff.filter((s) => s.online && s.role === "waiter").length ?? 0;
  const kitchenOn = b?.staff.filter((s) => s.online && s.role === "kitchen").length ?? 0;

  return (
    <Page
      title="Salla live"
      badge={<LivePill conn={conn} />}
      sub={
        <>
          {sqDay(new Date())}
          {b && ` · ${waitersOn} kamarierë dhe ${kitchenOn} në kuzhinë në turn`}
        </>
      }
      actions={
        <>
          {can(me, "toggle_sold_out") && (
            <button className={`${btn.outline} h-11`} onClick={() => setModal("soldout")}>
              Shëno “mbaroi”
            </button>
          )}
          {can(me, "reassign_tables") && (
            <button className={`${btn.outline} h-11`} onClick={() => setModal("reassign")}>
              Rishpërndaj tavolinat
            </button>
          )}
          {can(me, "pause_ordering") && (
            <button className={`${btn.danger} h-11`} onClick={() => setModal("pause")}>
              Ndalo porositë
            </button>
          )}
        </>
      }
    >
      {board.forbidden ? (
        <ErrorState text="Roli juaj nuk i sheh shifrat e ditës." />
      ) : !b ? (
        board.error ? <ErrorState text={board.error} onRetry={reload} /> : <Skeleton rows={6} />
      ) : (
        <>
          {b.latest_closure && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-guest-ink px-4 py-3 text-tablio-on">
              <span className="rounded-full bg-tablio-olive px-3 py-1 text-sm font-semibold text-tablio-olive-ink">Sapo ndodhi</span>
              <span className="flex-1 text-[15px] font-semibold md:text-base">
                Tavolina {b.latest_closure.table_number ?? "?"} pagoi {money(b.latest_closure.total)}
                {b.latest_closure.payment_method && ` me ${b.latest_closure.payment_method === "card" ? "kartë" : "para"}`}
                {b.latest_closure.minutes !== null && ` · ulur ${b.latest_closure.minutes} min`}
                {b.latest_closure.rating !== null && ` · ${"★".repeat(b.latest_closure.rating)}`}
              </span>
              <span className="text-sm text-tablio-on/60">
                {b.latest_closure.by && `${b.latest_closure.by} · `}
                {hhmm(b.latest_closure.closed_at)}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label="Të ardhurat sot" value={<CountUp value={b.today.revenue} format={money} />} delta={change(b.today.revenue, b.last_week.revenue)} versus={`nga ${weekday} e kaluar`} />
            <Kpi label="Porosi sot" value={<CountUp value={b.today.orders} />} foot={`mesatarja ${money(b.today.avg_order)}`} delta={change(b.today.orders, b.last_week.orders)} versus="" />
            <Kpi
              label="Koha mesatare e porosisë"
              value={minSec(b.today.kitchen_min)}
              foot={`objektivi ${b.ticket_target_min} min`}
              meter={b.today.kitchen_min === null ? null : Math.min(1, b.today.kitchen_min / b.ticket_target_min)}
            />
            <Kpi
              label="Tavolina të zëna"
              value={`${b.tables_busy} / ${b.tables_total}`}
              foot={[b.tables_waiting_food && `${b.tables_waiting_food} presin ushqimin`, b.open_calls && `${b.open_calls} thirrje`].filter(Boolean).join(" · ") || "asnjë në pritje"}
              warn={b.tables_waiting_food > 0 || b.open_calls > 0}
            />
          </div>

          <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card title="Salla tani">
              <FloorTiles tables={floor.data} now={now} />
            </Card>
            <Card title="Stafi në turn">
              <ul className="flex flex-col gap-2.5">
                {b.staff.map((s) => (
                  <li key={s.id} className="flex items-center gap-3">
                    <Avatar name={s.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{s.name}</span>
                      <span className="block truncate text-sm text-guest-muted">
                        {ROLE[s.role] ?? s.role}
                        {s.table_numbers.length > 0 && ` · ${s.table_numbers.map((n) => `T${n}`).join(", ")}`}
                      </span>
                    </span>
                    {s.online ? (
                      <Pill className="bg-status-ready-tint text-status-ready-deep">{s.role === "kitchen" ? "Në punë" : "Në sallë"}</Pill>
                    ) : (
                      <span className="text-xs text-guest-faint">{s.last_seen_at ? `parë ${hhmm(s.last_seen_at)}` : "jo sot"}</span>
                    )}
                  </li>
                ))}
                {b.staff.length === 0 && <Empty title="Asnjë anëtar stafi" body="Shtoni stafin te Stafi." />}
              </ul>
            </Card>
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <Card title="Presin më gjatë">
              {b.longest_waiting.length === 0 ? (
                <p className="py-4 text-center text-guest-muted">Asnjë porosi në pritje.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {b.longest_waiting.map((w) => {
                    const late = w.minutes >= b.ticket_target_min;
                    const warn = w.minutes >= b.ticket_target_min / 2;
                    return (
                      <li key={w.order_id}>
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate">
                            <b>T{w.table_number ?? "?"}</b> <span className="text-guest-muted">· {w.summary}</span>
                          </span>
                          <Pill className={late ? "bg-status-alert text-tablio-on" : warn ? "bg-status-preparing text-guest-ink" : "bg-guest-chip"}>{Math.floor(w.minutes)} min</Pill>
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-guest-chip">
                          <div
                            className={`h-full rounded-full ${late ? "bg-status-alert" : warn ? "bg-status-preparing" : "bg-guest-ink"}`}
                            style={{ width: `${Math.min(100, (w.minutes / b.ticket_target_min) * 100)}%` }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
            <Card title="Kuzhina sipas stacionit">
              <ul className="flex flex-col">
                {b.stations.map((s) => (
                  <li key={s.code} className="flex items-center gap-3 border-b border-guest-line py-2.5 last:border-0">
                    <span className="flex-1 font-semibold">{s.name}</span>
                    <span className="text-sm text-guest-muted">{s.queue} në radhë</span>
                    <Pill className={s.avg_min !== null && s.avg_min > b.ticket_target_min ? "bg-status-preparing-tint text-status-preparing-deep" : "bg-status-ready-tint text-status-ready-deep"}>
                      {s.avg_min === null ? "–" : `${s.avg_min.toFixed(1).replace(".", ",")} min`}
                    </Pill>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-guest-muted">Mesatarja e orës së fundit</p>
            </Card>
            <Card title="Sot vs. java e kaluar">
              <HourBars points={b.hourly} />
            </Card>
          </div>
        </>
      )}

      {modal === "soldout" && <SoldOutModal onClose={() => setModal(null)} />}
      {modal === "reassign" && b && (
        <ReassignModal tables={floor.data ?? []} staff={b.staff} onClose={() => setModal(null)} onDone={reload} />
      )}
      {modal === "pause" && <PauseModal tables={floor.data ?? []} onClose={() => setModal(null)} onDone={reload} />}
    </Page>
  );
}

function Kpi({
  label,
  value,
  foot,
  delta,
  versus,
  meter,
  warn,
}: {
  label: string;
  value: ReactNode;
  foot?: string;
  delta?: { pct: number; up: boolean } | null;
  versus?: string;
  meter?: number | null;
  warn?: boolean;
}) {
  return (
    <section className="flex flex-col gap-1.5 rounded-xl border border-guest-line bg-tablio-card p-4 md:p-5">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-guest-muted">{label}</h2>
      <p className="font-serif tracking-[-0.015em] text-3xl font-medium tabular-nums md:text-[40px] md:leading-tight">{value}</p>
      {meter !== undefined && meter !== null && (
        <div className="h-1.5 rounded-full bg-guest-chip" role="meter" aria-valuenow={Math.round(meter * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
          <div className={`h-full rounded-full ${meter >= 1 ? "bg-status-alert" : "bg-status-ready"}`} style={{ width: `${meter * 100}%` }} />
        </div>
      )}
      {delta !== undefined && delta !== null && (
        <p className={`text-sm font-semibold ${delta.up ? "text-status-ready-deep" : "text-status-alert"}`}>
          {delta.up ? "▲" : "▼"} {delta.pct}% {versus}
        </p>
      )}
      {foot && <p className={`text-sm ${warn ? "font-semibold text-status-preparing-deep" : "text-guest-muted"}`}>{foot}</p>}
    </section>
  );
}

function FloorTiles({ tables, now }: { tables: FloorTable[] | null; now: number }) {
  if (!tables) return <Skeleton rows={2} />;
  if (!tables.length) return <Empty title="S'ka tavolina" body="Shtojini te Tavolinat & QR." />;
  const legend = [...new Map(tables.filter((t) => t.waiter_initials).map((t) => [t.waiter_initials, t.waiter_name])).entries()];
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
        {tables.map((t) => {
          const st = TABLE_STATE[t.state];
          const mins = t.since && t.state !== "free" ? minutesSince(t.since, now) : null;
          return (
            <div key={t.id} title={`T${t.number}: ${st.label}`} className={`flex h-20 flex-col justify-between rounded-xl p-2.5 ${st.tile}`}>
              <span className="flex items-start justify-between">
                <span className="font-serif tracking-[-0.015em] text-xl font-medium leading-none">T{t.number}</span>
                <span className="text-[11px] font-semibold opacity-70">{t.waiter_initials}</span>
              </span>
              <span className="truncate text-xs font-semibold">
                {st.label}
                {mins !== null && (t.state === "waiting" || t.state === "calling" || t.state === "bill") && ` ${mins} min`}
              </span>
            </div>
          );
        })}
      </div>
      {legend.length > 0 && <p className="mt-3 text-xs text-guest-muted">{legend.map(([i, n]) => `${i} ${n.split(" ")[0]}`).join(" · ")}</p>}
    </>
  );
}

function HourBars({ points }: { points: SeriesPoint[] }) {
  const max = Math.max(1, ...points.flatMap((p) => [p.revenue, p.compare ?? 0]));
  const nowHour = new Date().getHours();
  if (!points.some((p) => p.revenue || p.compare)) return <p className="py-4 text-center text-guest-muted">Ende pa shitje sot.</p>;
  return (
    <figure>
      <div className="flex h-40 items-end gap-1.5" role="img" aria-label="Të ardhurat sipas orës, sot dhe e njëjta ditë javën e kaluar">
        {points.map((p) => (
          <div key={p.label} className="flex h-full flex-1 flex-col justify-end" title={`${p.label}:00 · sot ${money(p.revenue)} · java e kaluar ${money(p.compare ?? 0)}`}>
            <div className="flex h-full items-end gap-0.5">
              <div className={`flex-1 rounded-t ${Number(p.label) === nowHour ? "bg-tablio-olive" : "bg-guest-ink"}`} style={{ height: `${(p.revenue / max) * 100}%` }} />
              <div className="flex-1 rounded-t bg-tablio-line-strong" style={{ height: `${((p.compare ?? 0) / max) * 100}%` }} />
            </div>
            <span className="mt-1 text-center text-[11px] text-guest-muted">{p.label}</span>
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex gap-4 text-xs text-guest-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-guest-ink" />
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
      <div role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-3xl bg-tablio-card sm:max-w-xl sm:rounded-xl">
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

function SoldOutModal({ onClose }: { onClose: () => void }) {
  const slug = useSlug();
  const menu = useLoad<Category[]>(`/guest/${encodeURIComponent(slug)}/menu`);
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const all = (menu.data ?? []).flatMap((c) => c.items);
    const needle = q.trim().toLowerCase();
    return (needle ? all.filter((i) => i.name.toLowerCase().includes(needle)) : all).sort((a, b) => Number(a.available) - Number(b.available) || a.name.localeCompare(b.name));
  }, [menu.data, q]);
  const set = (id: string, name: string, available: boolean) =>
    void attempt(() => api.put(`/menu/items/${id}/availability`, { available }), available ? `${name} ka sërish` : `${name}: mbaroi`).then(() => menu.reload());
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
