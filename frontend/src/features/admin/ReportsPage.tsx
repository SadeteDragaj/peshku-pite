/* Raportet – revenue, orders, average order and kitchen time for a day, week or month, compared with
 * the period before; revenue bars, best and worst sellers, busy hours, waiters and stations.
 * Export as CSV (one row per order) or PDF (summary). Charts are plain divs: no chart library. */

import { useState } from "react";
import type { ItemRank, Report, SeriesPoint, StationLoad, Totals } from "../staff/types";
import { Card, Empty, Loader, attempt, btn, download, money, useLoad } from "../staff/kit";
import { Page } from "./AdminShell";

type Period = Report["period"];

const PERIODS: { id: Period; label: string }[] = [
  { id: "day", label: "Ditore" },
  { id: "week", label: "Javore" },
  { id: "month", label: "Mujore" },
];

export const MONTHS = ["janar", "shkurt", "mars", "prill", "maj", "qershor", "korrik", "gusht", "shtator", "tetor", "nëntor", "dhjetor"];
const MONTHS_SHORT = ["jan", "shk", "mar", "pri", "maj", "qer", "kor", "gus", "sht", "tet", "nën", "dhj"];
/** Monday first – the backend's weekday() order */
const DAYS_SHORT = ["Hë", "Ma", "Më", "En", "Pr", "Sh", "Di"];
const DAYS_LONG = ["e hënë", "e martë", "e mërkurë", "e enjte", "e premte", "e shtunë", "e diel"];

/* ------------------------------------------------------------------ dates (local, "YYYY-MM-DD") */

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
/** Monday = 0 … Sunday = 6 */
const weekday = (d: Date) => (d.getDay() + 6) % 7;

function shift(day: string, period: Period, dir: 1 | -1): string {
  const d = parseDay(day);
  if (period === "day") d.setDate(d.getDate() + dir);
  else if (period === "week") d.setDate(d.getDate() + 7 * dir);
  else return isoDay(new Date(d.getFullYear(), d.getMonth() + dir, 1));
  return isoDay(d);
}

/** Start of the period containing *day* (same rule as the backend's period_range). */
function periodStart(day: string, period: Period): string {
  const d = parseDay(day);
  if (period === "week") d.setDate(d.getDate() - weekday(d));
  if (period === "month") d.setDate(1);
  return isoDay(d);
}

/** Last day (inclusive) of the period starting on *start*. */
function periodEnd(start: string, period: Period): string {
  const d = parseDay(start);
  if (period === "week") d.setDate(d.getDate() + 6);
  if (period === "month") return isoDay(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  return isoDay(d);
}

export function rangeText(period: Period, start: string, end: string): string {
  const a = parseDay(start);
  const b = parseDay(end);
  if (period === "day") return `${DAYS_LONG[weekday(a)]}, ${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
  if (period === "month") return `${MONTHS[a.getMonth()][0].toUpperCase()}${MONTHS[a.getMonth()].slice(1)} ${a.getFullYear()}`;
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  if (a.getFullYear() === b.getFullYear()) return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  return `${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
}

/* ------------------------------------------------------------------ numbers */

const num = (n: number, digits = 0) =>
  n.toLocaleString("sq-AL", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/\s/g, ".");

/** 12.9 → "12:54 min" */
export const minutes = (m: number | null) => {
  if (m === null || m === undefined) return "–";
  const s = Math.round(m * 60);
  return `${Math.floor(s / 60)}:${pad(s % 60)} min`;
};

/** Change in percent vs the previous period; null when there is nothing to compare with. */
export function change(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / prev) * 100;
}

/* ------------------------------------------------------------------ page */

export default function ReportsPage() {
  const [period, setPeriod] = useState<Period>("week");
  const today = isoDay(new Date());
  const [day, setDay] = useState(today);
  const state = useLoad<Report>(`/manager/reports?period=${period}&day=${day}`);
  const r = state.data;
  const matches = r && r.period === period && periodStart(day, period) === r.start;
  const isCurrent = periodStart(day, period) === periodStart(today, period);
  const start = matches ? r.start : periodStart(day, period);

  const exportAs = (format: "csv" | "pdf") =>
    attempt(() => download(`/manager/reports/export?format=${format}&period=${period}&day=${day}`, `raporti-${period}-${start}.${format}`));

  const actions = (
    <>
      <div role="group" aria-label="Periudha" className="flex h-11 rounded-xl bg-guest-chip p-1">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            aria-pressed={period === p.id}
            onClick={() => setPeriod(p.id)}
            className={`rounded-lg px-3.5 text-[15px] font-semibold ${period === p.id ? "bg-tablio-card shadow-sm" : "text-guest-muted hover:text-guest-ink"}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex h-11 items-center gap-1">
        <button aria-label="Periudha e mëparshme" onClick={() => setDay(shift(day, period, -1))} className={`${btn.outline} h-11 w-11 px-0`}>
          ‹
        </button>
        <button onClick={() => setDay(today)} disabled={isCurrent} className={`${btn.outline} h-11`}>
          Sot
        </button>
        <button
          aria-label="Periudha tjetër"
          onClick={() => setDay(shift(day, period, 1))}
          disabled={isCurrent}
          className={`${btn.outline} h-11 w-11 px-0`}
        >
          ›
        </button>
      </div>
      <button onClick={() => void exportAs("csv")} className={`${btn.outline} h-11`}>
        Eksporto CSV
      </button>
      <button onClick={() => void exportAs("pdf")} className={`${btn.dark} h-11`}>
        Eksporto PDF
      </button>
      <button onClick={() => void state.reload()} disabled={state.loading} className={`${btn.ghost} h-11`}>
        Rifresko
      </button>
    </>
  );

  const sub = rangeText(period, start, matches ? r.end : periodEnd(start, period));

  return (
    <Page title="Raportet" sub={sub} actions={actions}>
      <Loader state={state} rows={5}>
        {(data) => (
          <div className={`flex flex-col gap-4 transition-opacity ${state.loading ? "opacity-60" : ""}`} aria-busy={state.loading}>
            <Kpis totals={data.totals} previous={data.previous} />
            {data.totals.orders === 0 ? (
              <Empty title="S'ka porosi në këtë periudhë" body="Zgjidhni një periudhë tjetër me shigjetat lart." />
            ) : (
              <>
                <RevenueBars report={data} />
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card title="Më të shiturat">
                    <Ranking items={data.best_sellers} highlightFirst />
                  </Card>
                  <Heatmap grid={data.heatmap} from={data.period === "day" ? data.heatmap_from : null} />
                </div>
                <div className="grid gap-4 lg:grid-cols-3">
                  <Card title="Më pak të shiturat">
                    <Ranking items={data.worst_sellers} muted />
                  </Card>
                  <ByWaiter rows={data.by_waiter} total={data.totals.revenue} />
                  <ByStation rows={data.stations} />
                </div>
              </>
            )}
          </div>
        )}
      </Loader>
    </Page>
  );
}

/* ------------------------------------------------------------------ KPIs */

function Kpis({ totals, previous }: { totals: Totals; previous: Totals }) {
  const cards = [
    { label: "Të ardhurat", value: money(totals.revenue), delta: change(totals.revenue, previous.revenue), lowerIsBetter: false },
    { label: "Porosi", value: num(totals.orders), delta: change(totals.orders, previous.orders), lowerIsBetter: false },
    { label: "Vlera mesatare", value: money(totals.avg_order), delta: change(totals.avg_order, previous.avg_order), lowerIsBetter: false },
    { label: "Koha e kuzhinës", value: minutes(totals.kitchen_min), delta: change(totals.kitchen_min, previous.kitchen_min), lowerIsBetter: true },
  ];
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {cards.map((c) => (
        <section key={c.label} className="rounded-xl border border-guest-line bg-tablio-card p-4 md:p-5" aria-label={c.label}>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-guest-muted">{c.label}</h2>
          <p className="mt-2 font-serif tracking-[-0.015em] text-2xl font-medium tabular-nums md:text-[34px] md:leading-tight">{c.value}</p>
          <Delta value={c.delta} lowerIsBetter={c.lowerIsBetter} />
        </section>
      ))}
    </div>
  );
}

function Delta({ value, lowerIsBetter }: { value: number | null; lowerIsBetter: boolean }) {
  if (value === null) return <p className="mt-1 text-sm font-semibold text-guest-faint">– nga periudha e kaluar</p>;
  const rounded = Math.round(Math.abs(value));
  const up = value > 0;
  const good = value === 0 ? null : up !== lowerIsBetter;
  return (
    <p
      data-testid="delta"
      className={`mt-1 text-sm font-semibold tabular-nums ${good === null ? "text-guest-muted" : good ? "text-status-ready-deep" : "text-status-alert"}`}
    >
      {value === 0 ? "= " : up ? "▲ " : "▼ "}
      {rounded}% nga periudha e kaluar
    </p>
  );
}

/* ------------------------------------------------------------------ revenue bars */

function barLabel(p: SeriesPoint, period: Period, i: number, count: number): string | null {
  if (period === "day") return p.label;
  const d = parseDay(p.label);
  if (period === "week") return `${DAYS_SHORT[weekday(d)]} ${d.getDate()}`;
  // month: 1, 8, 15, 22 and the last day, like a calendar's week starts
  if (i === 0 || i === count - 1) return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
  return (d.getDate() - 1) % 7 === 0 && count - 1 - i >= 3 ? String(d.getDate()) : null;
}

function pointName(p: SeriesPoint, period: Period) {
  if (period === "day") return `ora ${p.label}:00`;
  const d = parseDay(p.label);
  return `${DAYS_LONG[weekday(d)]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function RevenueBars({ report }: { report: Report }) {
  const { series, period } = report;
  const max = Math.max(1, ...series.map((p) => Math.max(p.revenue, p.compare ?? 0)));
  const best = series.reduce<SeriesPoint | null>((b, p) => (p.revenue > 0 && (!b || p.revenue > b.revenue) ? p : b), null);
  const hasCompare = series.some((p) => p.compare !== null && p.compare !== undefined);
  const title = period === "day" ? "Të ardhurat sipas orës" : "Të ardhurat ditore";
  const note = [
    period !== "day" && "Fundjavat me ngjyrë të errët",
    best && `${period === "day" ? "ora më e mirë" : "dita më e mirë"}: ${pointName(best, period)}, ${money(best.revenue)}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Card title={title} aside={<span className="hidden text-right text-sm text-guest-muted md:block">{note}</span>}>
      <p className="mb-3 text-sm text-guest-muted md:hidden">{note}</p>
      <div className="flex h-56 items-end gap-[3px] md:h-64 md:gap-1.5" role="list" aria-label={title}>
        {series.map((p) => {
          const label = `${pointName(p, period)}: ${money(p.revenue)}, ${p.orders} porosi`;
          const fill = p === best ? "bg-tablio-olive" : period !== "day" && p.weekend ? "bg-guest-ink" : period === "day" ? "bg-guest-ink" : "bg-tablio-line-strong";
          return (
            <div key={p.label} role="listitem" aria-label={label} title={label} className="relative flex h-full min-w-0 flex-1 items-end gap-px">
              {hasCompare && (
                <div className="w-1/3 rounded-t bg-guest-line" style={{ height: `${((p.compare ?? 0) / max) * 100}%` }} aria-hidden="true" />
              )}
              <div className={`flex-1 rounded-t ${fill}`} style={{ height: `${Math.max(p.revenue > 0 ? 1.5 : 0, (p.revenue / max) * 100)}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-[3px] md:gap-1.5" aria-hidden="true">
        {series.map((p, i) => {
          const l = barLabel(p, period, i, series.length);
          return (
            <span key={p.label} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-xs text-guest-muted">
              {l ?? ""}
            </span>
          );
        })}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ rankings */

function Ranking({ items, highlightFirst = false, muted = false }: { items: ItemRank[]; highlightFirst?: boolean; muted?: boolean }) {
  if (!items.length) return <Empty title="S'ka artikuj" />;
  const max = Math.max(1, ...items.map((i) => i.quantity));
  return (
    <ol className="flex flex-col gap-3.5">
      {items.map((it, idx) => (
        <li key={it.menu_item_id}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-semibold">{it.name}</span>
            <span className="flex-none text-right text-sm tabular-nums text-guest-muted">
              {num(it.quantity)} copë · <b className="text-guest-ink">{money(it.revenue)}</b>
            </span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-guest-chip" aria-hidden="true">
            <div
              className={`h-2 rounded-full ${highlightFirst && idx === 0 ? "bg-tablio-olive" : muted ? "bg-guest-faint" : "bg-guest-ink"}`}
              style={{ width: `${(it.quantity / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ heatmap */

const HEAT = ["#E4DDD3", "#D6D9CC", "#B8C2AE", "#8C9A82", "#5E6E56", "#3F4A3A"];

function Heatmap({ grid, from }: { grid: number[][]; from: string | null }) {
  const used = new Set<number>();
  grid.forEach((row) => row.forEach((v, h) => v > 0 && used.add(h)));
  const hours = used.size
    ? Array.from({ length: Math.max(...used) - Math.min(...used) + 1 }, (_, i) => Math.min(...used) + i)
    : Array.from({ length: 14 }, (_, i) => 10 + i);
  const max = Math.max(0, ...grid.flat());
  const level = (v: number) => (v <= 0 || max === 0 ? 0 : Math.max(1, Math.ceil((v / max) * (HEAT.length - 1))));
  let peak: { d: number; h: number; v: number } | null = null;
  grid.forEach((row, d) => row.forEach((v, h) => (!peak || v > peak.v) && v > 0 && (peak = { d, h, v })));
  const p = peak as { d: number; h: number; v: number } | null;

  return (
    <Card title="Orët më të ngarkuara">
      {from && <p className="-mt-1 mb-3 text-sm text-guest-muted">4 javët e fundit (nga {parseDay(from).getDate()} {MONTHS[parseDay(from).getMonth()]})</p>}
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-xs" aria-label="Porositë sipas ditës dhe orës">
          <thead>
            <tr>
              <th scope="col" className="w-8" />
              {hours.map((h) => (
                <th key={h} scope="col" className="font-medium text-guest-muted">
                  {pad(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS_SHORT.map((dn, d) => (
              <tr key={dn}>
                <th scope="row" className="pr-1 text-left font-semibold">
                  {dn}
                </th>
                {hours.map((h) => {
                  const v = grid[d]?.[h] ?? 0;
                  const label = `${DAYS_LONG[d]}, ora ${pad(h)}: ${v} porosi`;
                  return (
                    <td key={h} className="p-0">
                      <div role="img" aria-label={label} title={label} className="h-7 min-w-[18px] rounded" style={{ background: HEAT[level(v)] }} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-sm text-guest-muted">
        <span>Pak</span>
        {HEAT.map((c) => (
          <span key={c} className="h-3.5 w-3.5 rounded-sm" style={{ background: c }} aria-hidden="true" />
        ))}
        <span>Shumë</span>
        {p && (
          <span>
            · Pik: {DAYS_LONG[p.d]}, ora {pad(p.h)} ({p.v} porosi)
          </span>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ waiters & stations */

function ByWaiter({ rows, total }: { rows: Report["by_waiter"]; total: number }) {
  return (
    <Card title="Sipas kamarierit">
      {rows.length === 0 ? (
        <Empty title="S'ka të dhëna" />
      ) : (
        <table className="w-full text-[15px]">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-guest-muted">
              <th scope="col" className="pb-2 font-semibold">Kamarieri</th>
              <th scope="col" className="pb-2 text-right font-semibold">Porosi</th>
              <th scope="col" className="pb-2 text-right font-semibold">Të ardhurat</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.waiter_id ?? "none"} className="border-t border-guest-line">
                <td className="py-2 pr-2">
                  {w.name || (w.waiter_id ? "–" : "Pa kamarier (tablet / QR)")}
                </td>
                <td className="py-2 text-right tabular-nums">{num(w.orders)}</td>
                <td className="py-2 text-right tabular-nums">
                  <b>{money(w.revenue)}</b>
                  {total > 0 && <span className="block text-xs text-guest-muted">{Math.round((w.revenue / total) * 100)}%</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function ByStation({ rows }: { rows: StationLoad[] }) {
  return (
    <Card title="Sipas stacionit">
      {rows.length === 0 ? (
        <Empty title="S'ka stacione" />
      ) : (
        <table className="w-full text-[15px]">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-guest-muted">
              <th scope="col" className="pb-2 font-semibold">Stacioni</th>
              <th scope="col" className="pb-2 text-right font-semibold">Koha mesatare</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.code} className="border-t border-guest-line">
                <td className="py-2 pr-2">{s.name}</td>
                <td className="py-2 text-right tabular-nums">{minutes(s.avg_min)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
