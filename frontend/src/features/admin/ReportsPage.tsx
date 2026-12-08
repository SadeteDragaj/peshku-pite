/* Raportet – revenue, orders, average order and kitchen time for a day, week, month or chosen dates,
 * compared with the period before; a revenue area chart, top dishes with photos, peak hours,
 * waiters and stations. Export as CSV (one row per order) or PDF (summary). Charts are SVG and
 * divs drawn here: no chart library. */

import { useMemo, useState } from "react";
import { photoSrcSet } from "../tablet/ui";
import type { ItemRank, Report, SeriesPoint, StationLoad, Totals } from "../staff/types";
import { Card, Empty, Loader, attempt, btn, download, money, useLoad } from "../staff/kit";
import { Page } from "./AdminShell";

type Period = Report["period"];

const PERIODS: { id: Period; label: string }[] = [
  { id: "day", label: "Ditore" },
  { id: "week", label: "Javore" },
  { id: "month", label: "Mujore" },
  { id: "range", label: "Datat" },
];

export const MONTHS = ["janar", "shkurt", "mars", "prill", "maj", "qershor", "korrik", "gusht", "shtator", "tetor", "nëntor", "dhjetor"];
const MONTHS_SHORT = ["jan", "shk", "mar", "pri", "maj", "qer", "kor", "gus", "sht", "tet", "nën", "dhj"];
/** Monday first – the backend's weekday() order */
const DAYS_SHORT = ["Hë", "Ma", "Më", "En", "Pr", "Sh", "Di"];
export const DAYS_LONG = ["e hënë", "e martë", "e mërkurë", "e enjte", "e premte", "e shtunë", "e diel"];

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
  if (period === "day" || period === "range") d.setDate(d.getDate() + dir);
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
  if (period === "day" || (period === "range" && start === end)) return `${DAYS_LONG[weekday(a)]}, ${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
  if (period === "month") return `${MONTHS[a.getMonth()][0].toUpperCase()}${MONTHS[a.getMonth()].slice(1)} ${a.getFullYear()}`;
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  if (a.getFullYear() === b.getFullYear()) return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  return `${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
}

/* ------------------------------------------------------------------ numbers */

const num = (n: number, digits = 0) =>
  n.toLocaleString("sq-AL", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/\s/g, ".");

/** 12.9 → "12:54 min"; an hour or more → "3 h 50 min" */
export const minutes = (m: number | null) => {
  if (m === null || m === undefined) return "–";
  if (m >= 60) {
    const whole = Math.round(m);
    return `${Math.floor(whole / 60)} h ${whole % 60} min`;
  }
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
  const monthAgo = (() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return isoDay(d);
  })();
  const [from, setFrom] = useState(monthAgo);
  const [to, setTo] = useState(today);
  const rangeOk = from <= to && from !== "" && to !== "";
  const query = period === "range" ? `period=range&start=${from}&end=${to}` : `period=${period}&day=${day}`;
  const state = useLoad<Report>(period === "range" && !rangeOk ? null : `/manager/reports?${query}`);
  const r = state.data;
  const matches = r && r.period === period && (period === "range" ? r.start === from && r.end === to : periodStart(day, period) === r.start);
  const isCurrent = periodStart(day, period) === periodStart(today, period);
  const start = period === "range" ? from : matches ? r.start : periodStart(day, period);
  const end = period === "range" ? to : matches ? r.end : periodEnd(start, period);

  const exportAs = (format: "csv" | "pdf") =>
    attempt(() => download(`/manager/reports/export?format=${format}&${query}`, `raporti-${period}-${start}${end !== start ? `-${end}` : ""}.${format}`));

  const actions = (
    <>
      <div role="group" aria-label="Periudha" className="flex h-11 rounded-full bg-tablio-chip p-1">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            aria-pressed={period === p.id}
            onClick={() => setPeriod(p.id)}
            className={`rounded-full px-3.5 text-[14px] font-semibold transition-colors ${period === p.id ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted hover:text-tablio-ink"}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      {period === "range" ? (
        <div className="flex h-11 items-center gap-1.5 rounded-full border border-tablio-line bg-tablio-card px-3" role="group" aria-label="Datat">
          <input type="date" aria-label="Nga data" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} className="bg-transparent text-sm font-semibold outline-none" />
          <span className="text-tablio-faint">–</span>
          <input type="date" aria-label="Deri më" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} className="bg-transparent text-sm font-semibold outline-none" />
        </div>
      ) : (
        <div className="flex h-11 items-center gap-1">
          <button aria-label="Periudha e mëparshme" onClick={() => setDay(shift(day, period, -1))} className={`${btn.outline} h-11 w-11 rounded-full px-0`}>
            ‹
          </button>
          <button onClick={() => setDay(today)} disabled={isCurrent} className={`${btn.outline} h-11 rounded-full`}>
            Sot
          </button>
          <button aria-label="Periudha tjetër" onClick={() => setDay(shift(day, period, 1))} disabled={isCurrent} className={`${btn.outline} h-11 w-11 rounded-full px-0`}>
            ›
          </button>
        </div>
      )}
      <div role="group" aria-label="Eksporto" className="flex h-11 overflow-hidden rounded-full border border-tablio-line bg-tablio-card">
        <button onClick={() => void exportAs("csv")} className="px-4 text-sm font-semibold hover:bg-tablio-chip" aria-label="Eksporto CSV">
          ↓ CSV
        </button>
        <span className="w-px bg-tablio-line" />
        <button onClick={() => void exportAs("pdf")} className="px-4 text-sm font-semibold hover:bg-tablio-chip" aria-label="Eksporto PDF">
          ↓ PDF
        </button>
      </div>
    </>
  );

  const sub = period === "range" && !rangeOk ? "Zgjidhni datat: e para para të dytës" : rangeText(period, start, end);

  return (
    <Page title="Raportet" sub={sub} actions={actions}>
      <Loader state={state} rows={5}>
        {(data) => (
          <div className={`flex flex-col gap-4 transition-opacity ${state.loading ? "opacity-60" : ""}`} aria-busy={state.loading}>
            <Kpis totals={data.totals} previous={data.previous} />
            {data.totals.orders === 0 ? (
              <Empty title="S'ka porosi në këtë periudhë" body="Zgjidhni një periudhë tjetër." />
            ) : (
              <>
                <RevenueArea report={data} />
                <Card title="Pjatat më të shitura" aside={<span className="text-xs text-tablio-faint">sipas copëve</span>}>
                  <TopDishes items={data.best_sellers} total={data.totals.revenue} />
                </Card>
                <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                  <Heatmap grid={data.heatmap} from={data.start === data.end ? data.heatmap_from : null} />
                  <Card title="Më pak të shiturat">
                    <Ranking items={data.worst_sellers} muted />
                  </Card>
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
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

export function Kpis({ totals, previous }: { totals: Totals; previous: Totals }) {
  const cards = [
    { label: "Të ardhurat", value: money(totals.revenue), delta: change(totals.revenue, previous.revenue), lowerIsBetter: false },
    { label: "Porosi", value: num(totals.orders), delta: change(totals.orders, previous.orders), lowerIsBetter: false },
    { label: "Vlera mesatare", value: money(totals.avg_order), delta: change(totals.avg_order, previous.avg_order), lowerIsBetter: false },
    { label: "Koha e kuzhinës", value: minutes(totals.kitchen_min), delta: change(totals.kitchen_min, previous.kitchen_min), lowerIsBetter: true },
  ];
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {cards.map((c) => (
        <section key={c.label} className="animate-enter rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4 md:p-5" aria-label={c.label}>
          <h2 className="label-caps text-tablio-faint">{c.label}</h2>
          <p className="mt-2 font-serif text-[28px] font-medium leading-none tracking-[-0.03em] tabular-nums md:text-[40px]">{c.value}</p>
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
      className={`mt-1 text-sm font-semibold tabular-nums ${good === null ? "text-guest-muted" : good ? "text-status-ready-deep" : "text-status-alert-deep"}`}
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

export function RevenueArea({ report }: { report: Report }) {
  const { series } = report;
  const byHour = report.start === report.end;
  const kind: Period = byHour ? "day" : report.period === "range" ? (series.length <= 14 ? "week" : "month") : report.period;
  const [hover, setHover] = useState<number | null>(null);
  const W = 1000;
  const H = 260;
  const PAD = { top: 16, bottom: 8 };
  const max = Math.max(1, ...series.map((p) => Math.max(p.revenue, p.compare ?? 0))) * 1.08;
  const hasCompare = series.some((p) => p.compare !== null && p.compare !== undefined);
  const x = (i: number) => (series.length === 1 ? W / 2 : (i / (series.length - 1)) * W);
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const revenue = series.map((p) => p.revenue);
  const best = useMemo(() => series.reduce<number>((bi, p, i) => (p.revenue > (series[bi]?.revenue ?? -1) ? i : bi), 0), [series]);
  const title = byHour ? "Të ardhurat sipas orës" : "Të ardhurat sipas ditës";
  const h = hover !== null ? series[hover] : null;
  const ticks = [0.25, 0.5, 0.75, 1].map((f) => (max / 1.08) * f);

  return (
    <Card
      title={title}
      aside={
        <span className="hidden items-center gap-4 text-xs text-tablio-muted md:flex">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded bg-tablio-olive" /> kjo periudhë
          </span>
          {hasCompare && (
            <span className="flex items-center gap-1.5">
              <span className="h-0 w-4 border-t-2 border-dashed border-tablio-line-strong" /> periudha e kaluar
            </span>
          )}
        </span>
      }
    >
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-56 w-full md:h-64" role="img" aria-label={`${title}: më e mira ${pointName(series[best], kind)}, ${money(series[best].revenue)}`} data-testid="revenue-area">
          <defs>
            <linearGradient id="rev-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="rgb(var(--t-olive))" stopOpacity="0.28" />
              <stop offset="100%" stopColor="rgb(var(--t-olive))" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} stroke="rgb(var(--t-line))" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          {hasCompare && <path d={path(series.map((p) => p.compare ?? 0))} fill="none" stroke="rgb(var(--t-line-strong))" strokeWidth="2" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />}
          <path d={`${path(revenue)} L${x(series.length - 1)},${H} L${x(0)},${H} Z`} fill="url(#rev-fill)" />
          <path d={path(revenue)} fill="none" stroke="rgb(var(--t-olive))" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H} stroke="rgb(var(--t-ink) / .25)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
          {series.map((p, i) => (
            <rect key={p.label} x={x(i) - W / series.length / 2} y={0} width={W / series.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={-1} aria-hidden="true" />
          ))}
        </svg>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-max -translate-x-1/2 rounded-[12px] border border-tablio-line/70 bg-tablio-card px-3 py-2 text-sm shadow-lift"
            style={{ left: `${Math.min(88, Math.max(12, (x(hover) / W) * 100))}%` }}
            role="status"
          >
            <p className="font-semibold">{pointName(h, kind)}</p>
            <p className="tabular-nums">
              {money(h.revenue)} · {h.orders} porosi
            </p>
            {h.compare !== null && h.compare !== undefined && <p className="text-xs tabular-nums text-tablio-muted">më parë {money(h.compare)}</p>}
          </div>
        )}
        <span className="pointer-events-none absolute right-0 top-0 text-[11px] tabular-nums text-tablio-faint">{money(max / 1.08)}</span>
      </div>
      <div className="mt-2 flex" aria-hidden="true">
        {series.map((p, i) => {
          const l = barLabel(p, kind, i, series.length);
          return (
            <span key={p.label} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[11px] text-tablio-faint">
              {l ?? ""}
            </span>
          );
        })}
      </div>
      <ul className="sr-only" aria-label={title}>
        {series.map((p) => (
          <li key={p.label} aria-label={`${pointName(p, kind)}: ${money(p.revenue)}, ${p.orders} porosi`} />
        ))}
      </ul>
    </Card>
  );
}

/* ------------------------------------------------------------------ top dishes */

export function TopDishes({ items, total, cols = "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5" }: { items: ItemRank[]; total: number; cols?: string }) {
  if (!items.length) return <Empty title="S'ka artikuj" />;
  return (
    <ol className={`grid gap-3 ${cols}`} data-testid="top-dishes">
      {items.slice(0, 10).map((it, i) => (
        <li key={it.menu_item_id} className="group flex animate-enter flex-col overflow-hidden rounded-[16px] border border-tablio-line/70 bg-tablio-bg/50" style={{ animationDelay: `${i * 40}ms` }}>
          <div className="relative aspect-[4/3] overflow-hidden bg-tablio-chip">
            {it.image_url ? (
              <img src={it.image_url} srcSet={photoSrcSet(it.image_url)} sizes="220px" alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 ease-silk group-hover:scale-105" />
            ) : (
              <span className="flex h-full items-center justify-center font-serif text-4xl font-medium italic text-tablio-faint">{it.name[0]}</span>
            )}
            <span className={`absolute left-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-xs font-bold ${i === 0 ? "bg-tablio-olive text-tablio-olive-ink" : "bg-tablio-card/90 text-tablio-ink"}`}>{i + 1}</span>
          </div>
          <div className="flex flex-1 flex-col gap-0.5 p-3">
            <span className="line-clamp-2 text-[14px] font-semibold leading-snug">{it.name}</span>
            <span className="mt-auto pt-1 text-xs tabular-nums text-tablio-muted">
              {num(it.quantity)} copë · <b className="text-tablio-ink">{money(it.revenue)}</b>
              {total > 0 && ` · ${Math.round((it.revenue / total) * 100)}%`}
            </span>
          </div>
        </li>
      ))}
    </ol>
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

/** Busy-hours ramp: the card's chip colour, then olive at rising strength (works in light and dark). */
const HEAT = ["rgb(var(--t-chip))", "rgb(var(--t-olive) / .18)", "rgb(var(--t-olive) / .34)", "rgb(var(--t-olive) / .52)", "rgb(var(--t-olive) / .74)", "rgb(var(--t-olive))"];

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
                      <div role="img" aria-label={label} title={label} className="h-7 min-w-[18px] rounded-[6px] transition-colors duration-500" style={{ background: HEAT[level(v)] }} />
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
