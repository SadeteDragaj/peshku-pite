/* Përmbledhje – the owner's month at a glance: revenue against last month, the daily curve, best
 * sellers with their photos and the busiest days (by weekday, and the best dates). Built from the
 * same monthly report the Raportet page shows. */

import { Link } from "react-router-dom";
import { tenantPath, useSlug } from "../../lib/tenant";
import { Card, Loader, NoAccess, SQ_WEEKDAYS, money, useLiveReload, useLoad } from "../staff/kit";
import type { Report, SeriesPoint } from "../staff/types";
import { Page } from "./AdminShell";
import { DAYS_LONG, Kpis, MONTHS, RevenueArea, TopDishes, isoDay } from "./ReportsPage";

/** Orders per weekday (Mon..Sun) from the report's weekday × hour grid. */
export function weekdayTotals(heatmap: number[][]): number[] {
  return Array.from({ length: 7 }, (_, d) => (heatmap[d] ?? []).reduce((s, n) => s + n, 0));
}

/** The *n* days with the most revenue, best first; days with none are left out. */
export function bestDays(series: SeriesPoint[], n = 3): SeriesPoint[] {
  return series
    .filter((p) => p.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue || a.label.localeCompare(b.label))
    .slice(0, n);
}

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return `${SQ_WEEKDAYS[date.getDay()]}, ${d} ${MONTHS[m - 1]}`;
};

export default function OverviewPage() {
  const slug = useSlug();
  const today = isoDay(new Date());
  const state = useLoad<Report>(`/manager/reports?period=month&day=${today}`);
  useLiveReload(() => void state.reload(), (e) => e.event === "order_closed" || e.event === "tab_closed");
  const [y, m] = today.split("-").map(Number);
  const month = `${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${y}`;

  if (state.forbidden) {
    return (
      <Page title="Përmbledhje">
        <NoAccess what="përmbledhjen" />
      </Page>
    );
  }
  return (
    <Page
      title="Përmbledhje"
      sub={`${month} · muaji deri sot, krahasuar me muajin e kaluar`}
      actions={
        <Link to={tenantPath(slug, "manager/reports")} className="inline-flex h-11 items-center rounded-xl border border-tablio-line px-4 text-sm font-medium hover:bg-tablio-chip">
          Raporti i plotë →
        </Link>
      }
    >
      <Loader state={state} rows={6}>
          {(r) => (
            <div className="flex flex-col gap-5">
              <Kpis totals={r.totals} previous={r.previous} />
              <RevenueArea report={r} />
              <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                <Card title="Më të shiturat këtë muaj" aside={<span className="text-xs text-tablio-faint">sipas copëve</span>}>
                  <TopDishes items={r.best_sellers.slice(0, 4)} total={r.totals.revenue} cols="grid-cols-2 sm:grid-cols-4" />
                </Card>
                <BusiestDays report={r} />
              </div>
            </div>
          )}
      </Loader>
    </Page>
  );
}

function BusiestDays({ report }: { report: Report }) {
  const totals = weekdayTotals(report.heatmap);
  const max = Math.max(1, ...totals);
  const top = totals.indexOf(Math.max(...totals));
  const days = bestDays(report.series);
  const empty = totals.every((n) => n === 0);
  return (
    <Card title="Ditët më të ngarkuara" aside={<span className="text-xs text-tablio-faint">porosi sipas ditës së javës</span>}>
      {empty ? (
        <p className="text-[15px] text-tablio-muted">Ende pa porosi këtë muaj.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <ul className="flex flex-col gap-2" data-testid="weekday-bars">
            {totals.map((n, d) => (
              <li key={d} className="grid grid-cols-[84px_minmax(0,1fr)_40px] items-center gap-3 text-sm">
                <span className={d === top ? "font-semibold" : "text-tablio-muted"}>{DAYS_LONG[d]}</span>
                <span className="h-2.5 overflow-hidden rounded-full bg-tablio-chip" role="meter" aria-label={`${DAYS_LONG[d]}: ${n} porosi`} aria-valuenow={n} aria-valuemin={0} aria-valuemax={max}>
                  <span className={`block h-full rounded-full transition-[width] duration-700 ease-silk ${d === top ? "bg-tablio-olive" : "bg-tablio-line-strong"}`} style={{ width: `${(n / max) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums text-tablio-muted">{n}</span>
              </li>
            ))}
          </ul>
          {days.length > 0 && (
            <div>
              <p className="label-caps mb-2 text-tablio-faint">Ditët më të mira</p>
              <ol className="flex flex-col divide-y divide-tablio-line/70" data-testid="best-days">
                {days.map((p, i) => (
                  <li key={p.label} className="flex items-center gap-3 py-2.5">
                    <span className={`flex h-7 w-7 flex-none items-center justify-center rounded-full text-xs font-bold ${i === 0 ? "bg-tablio-olive text-tablio-olive-ink" : "bg-tablio-chip"}`}>{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{dateLabel(p.label)}</span>
                    <span className="text-xs text-tablio-muted">{p.orders} porosi</span>
                    <b className="tabular-nums">{money(p.revenue)}</b>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
