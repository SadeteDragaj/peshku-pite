/* Porositë – order history: filter by days, status, table and waiter; 50 per page; tap a row for
 * its items, timestamps and kitchen time. Live while the range includes today. */

import { Fragment, useState } from "react";
import type { Order } from "../kds/types";
import { toMs } from "../../lib/time";
import {
  Empty,
  Field,
  Loader,
  ORDER_STATUS,
  Pill,
  btn,
  hhmm,
  input,
  money,
  shortId,
  useLiveReload,
  useLoad,
} from "../staff/kit";
import { Page } from "./AdminShell";

interface OrderList {
  items: Order[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

const PAGE_SIZE = 50;
const MONTHS_SHORT = ["jan", "shk", "mar", "pri", "maj", "qer", "kor", "gus", "sht", "tet", "nën", "dhj"];

const STATUSES: { id: string; label: string }[] = [
  { id: "", label: "Të gjitha" },
  ...["pending", "preparing", "ready", "served", "voided"].map((id) => ({ id, label: ORDER_STATUS[id].label })),
];

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateShort = (iso: string) => {
  const d = new Date(toMs(iso));
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
};

export const orderTotal = (o: Order) => o.items.reduce((s, i) => s + i.subtotal, 0);
export const itemsSummary = (o: Order) => o.items.map((i) => `${i.quantity}× ${i.name ?? "Artikull"}`).join(", ");
const kitchenMin = (o: Order) => (o.ready_at ? Math.max(0, Math.round((toMs(o.ready_at) - toMs(o.created_at)) / 60000)) : null);

/** The list query for the filters (blank filters are left out). */
export function ordersQuery(f: { from: string; to: string; status: string; table: string; waiter: string; page: number }) {
  const q = new URLSearchParams({ page: String(f.page), page_size: String(PAGE_SIZE) });
  if (f.from) q.set("day_from", f.from);
  if (f.to) q.set("day_to", f.to);
  if (f.status) q.set("status", f.status);
  const table = Number(f.table);
  if (f.table.trim() && Number.isInteger(table) && table >= 1) q.set("table_number", String(table));
  if (f.waiter) q.set("waiter_id", f.waiter);
  return `/orders/?${q.toString()}`;
}

/** Reloads the list on order events; mounted only while the range includes today. */
function LiveOrders({ reload }: { reload: () => void }) {
  useLiveReload(reload, (e) => !!e.event?.startsWith("order"));
  return null;
}

export default function OrdersPage() {
  const today = isoDay(new Date());
  const [from, setFromRaw] = useState(today);
  const [to, setToRaw] = useState(today);
  const [status, setStatusRaw] = useState("");
  const [table, setTableRaw] = useState("");
  const [waiter, setWaiterRaw] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);

  // Any filter change starts again from the first page
  const reset = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(1);
  };
  const [setFrom, setTo, setStatus, setTable, setWaiter] = [setFromRaw, setToRaw, setStatusRaw, setTableRaw, setWaiterRaw].map(reset);

  const state = useLoad<OrderList>(ordersQuery({ from, to, status, table, waiter, page }));
  const staff = useLoad<{ id: string; name: string }[]>("/waiter/staff");
  const names: Record<string, string> = Object.fromEntries((staff.data ?? []).map((w) => [w.id, w.name]));
  const includesToday = (!from || from <= today) && (!to || to >= today);
  const multiDay = from !== to || !from;

  const filters = (
    <div className="grid grid-cols-2 gap-3 rounded-xl border border-guest-line bg-tablio-card p-4 md:grid-cols-3 lg:grid-cols-6">
      <Field label="Nga data">
        <input type="date" className={input} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Field label="Deri më">
        <input type="date" className={input} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <Field label="Statusi">
        <select className={input} value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUSES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Tavolina">
        <input type="number" inputMode="numeric" min={1} placeholder="p.sh. 7" className={input} value={table} onChange={(e) => setTable(e.target.value)} />
      </Field>
      <Field label="Kamarieri">
        <select className={input} value={waiter} onChange={(e) => setWaiter(e.target.value)}>
          <option value="">Të gjithë</option>
          {(staff.data ?? []).map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex items-end">
        <button
          className={`${btn.ghost} h-11 w-full`}
          onClick={() => {
            setFrom(today);
            setTo(today);
            setStatus("");
            setTable("");
            setWaiter("");
          }}
        >
          Pastro filtrat
        </button>
      </div>
    </div>
  );

  return (
    <Page
      title="Porositë"
      sub={state.data ? `${state.data.total} porosi gjithsej` : "Historiku i porosive"}
      actions={
        <button onClick={() => void state.reload()} disabled={state.loading} className={`${btn.outline} h-11`}>
          Rifresko
        </button>
      }
    >
      {includesToday && <LiveOrders reload={() => void state.reload()} />}
      {filters}
      <Loader state={state} rows={6}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty title="S'ka porosi" body="Asnjë porosi nuk përputhet me filtrat. Provoni një periudhë tjetër ose pastroni filtrat." />
          ) : (
            <div className={`flex flex-col gap-3 transition-opacity ${state.loading ? "opacity-60" : ""}`} aria-busy={state.loading}>
              <div className="overflow-hidden rounded-xl border border-guest-line bg-tablio-card max-md:border-0 max-md:bg-transparent">
                <div
                  className="hidden grid-cols-[110px_80px_70px_140px_minmax(0,1fr)_130px_100px] gap-3 border-b border-guest-line px-4 py-3 text-xs font-semibold uppercase tracking-wider text-guest-muted md:grid"
                  aria-hidden="true"
                >
                  <span>Ora</span>
                  <span>Porosia</span>
                  <span>Tav.</span>
                  <span>Kamarieri</span>
                  <span>Artikujt</span>
                  <span>Statusi</span>
                  <span className="text-right">Totali</span>
                </div>
                <ul className="flex flex-col max-md:gap-3">
                  {data.items.map((o) => (
                      <OrderRow
                        key={o.id}
                        o={o}
                        waiter={o.waiter_id ? names[o.waiter_id] ?? "–" : "Tablet / QR"}
                        withDate={multiDay}
                        expanded={open === o.id}
                        onToggle={() => setOpen(open === o.id ? null : o.id)}
                      />
                  ))}
                </ul>
              </div>
              <nav aria-label="Faqet" className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[15px] text-guest-muted tabular-nums">
                  faqja {data.page} nga {data.pages} · {data.total} porosi
                </span>
                <div className="flex gap-2">
                  <button className={`${btn.outline} h-11`} disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>
                    ‹ Para
                  </button>
                  <button className={`${btn.outline} h-11`} disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>
                    Pas ›
                  </button>
                </div>
              </nav>
            </div>
          )
        }
      </Loader>
    </Page>
  );
}

function OrderRow({ o, waiter, withDate, expanded, onToggle }: { o: Order; waiter: string; withDate: boolean; expanded: boolean; onToggle: () => void }) {
  const st = ORDER_STATUS[o.status] ?? { label: o.status, pill: "bg-guest-chip text-guest-ink" };
  const voided = o.status === "voided";
  const total = money(orderTotal(o));
  return (
    <li className="border-guest-line md:border-b md:last:border-b-0 max-md:rounded-xl max-md:border max-md:bg-tablio-card">
      <button
        aria-expanded={expanded}
        onClick={onToggle}
        className="grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 px-4 py-3 text-left text-[15px] hover:bg-guest-bg md:grid-cols-[110px_80px_70px_140px_minmax(0,1fr)_130px_100px] md:items-center"
      >
        <span className="tabular-nums max-md:font-semibold">
          {hhmm(o.created_at)}
          {withDate && <span className="ml-1.5 text-sm text-guest-muted">{dateShort(o.created_at)}</span>}
          <span className="ml-2 text-sm font-normal text-guest-muted md:hidden">
            {shortId(o.id)} · T{o.table_number ?? "–"} · {waiter}
          </span>
        </span>
        <span className="hidden font-mono text-sm text-guest-muted md:block">{shortId(o.id)}</span>
        <span className="hidden font-semibold md:block">T{o.table_number ?? "–"}</span>
        <span className="hidden truncate md:block">{waiter}</span>
        <span className="col-span-2 truncate text-guest-muted md:col-span-1 md:text-guest-ink max-md:order-last">{itemsSummary(o)}</span>
        <span className="max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end md:block">
          <Pill className={st.pill}>{st.label}</Pill>
        </span>
        <span className={`text-right font-semibold tabular-nums max-md:hidden ${voided ? "text-guest-faint line-through" : ""}`}>{total}</span>
        <span className={`col-span-2 text-right font-semibold tabular-nums md:hidden max-md:order-last ${voided ? "text-guest-faint line-through" : ""}`}>{total}</span>
      </button>
      {expanded && <OrderDetail o={o} />}
    </li>
  );
}

function OrderDetail({ o }: { o: Order }) {
  const km = kitchenMin(o);
  const times: [string, string | null | undefined][] = [
    ["Krijuar", o.created_at],
    ["Në përgatitje", o.preparing_at],
    ["Gati", o.ready_at],
    ["Shërbyer", o.served_at],
  ];
  return (
    <div className="grid gap-4 border-t border-guest-line bg-guest-bg px-4 py-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] max-md:rounded-b-2xl">
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-guest-muted">Artikujt</h3>
        <ul className="flex flex-col gap-2">
          {o.items.map((i) => (
            <li key={i.id} className="flex justify-between gap-3 text-[15px]">
              <span className="min-w-0">
                <b>
                  {i.quantity}× {i.name ?? "Artikull"}
                </b>
                {i.size && <span className="text-guest-muted"> · {i.size}</span>}
                {!!i.addons?.length && <span className="block text-sm text-guest-muted">+ {i.addons.map((a) => a.name).join(", ")}</span>}
                {i.special_instructions && <span className="block text-sm italic text-guest-muted">“{i.special_instructions}”</span>}
              </span>
              <span className="flex-none tabular-nums">{money(i.subtotal)}</span>
            </li>
          ))}
        </ul>
        {o.notes && <p className="mt-3 text-sm text-guest-muted">Shënim: {o.notes}</p>}
      </div>
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-guest-muted">Koha</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px]">
          {times.map(([label, at]) => (
            <Fragment key={label}>
              <dt className="text-guest-muted">{label}</dt>
              <dd className="text-right tabular-nums">{at ? hhmm(at) : "–"}</dd>
            </Fragment>
          ))}
          <dt className="text-guest-muted">Koha e kuzhinës</dt>
          <dd className="text-right font-semibold tabular-nums">{km === null ? "–" : `${km} min`}</dd>
        </dl>
      </div>
    </div>
  );
}
