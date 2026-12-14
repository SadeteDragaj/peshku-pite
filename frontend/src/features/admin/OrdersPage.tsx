/* Porositë – order history: status chips, then days, table and waiter; 50 per page; a row opens a
 * side drawer with the items, the timeline and the kitchen time. Live while the range includes today. */

import { useState } from "react";
import { startMs } from "../kds/schedule";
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
import { Drawer } from "../staff/drawer";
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
const STATUS_DOT: Record<string, string> = {
  pending: "bg-status-new",
  preparing: "bg-status-preparing",
  ready: "bg-status-ready",
  served: "bg-tablio-faint",
  voided: "bg-status-alert",
};

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateShort = (iso: string) => {
  const d = new Date(toMs(iso));
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
};

export const orderTotal = (o: Order) => o.items.reduce((s, i) => s + i.subtotal, 0);
export const itemsSummary = (o: Order) => o.items.map((i) => `${i.quantity}× ${i.name ?? "Artikull"}`).join(", ");
/** Hotel orders only; a restaurant order has no payment of its own. */
const PAYMENT: Record<string, string> = { room: "Në llogari të dhomës", card: "Kartë në derë", door: "Para në derë" };
const kitchenMin = (o: Order) => (o.ready_at ? Math.max(0, Math.round((toMs(o.ready_at) - startMs(o)) / 60000)) : null);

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
  const [openId, setOpenId] = useState<string | null>(null);

  // Any filter change starts again from the first page
  const reset = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(1);
  };
  const [setFrom, setTo, setStatus, setTable, setWaiter] = [setFromRaw, setToRaw, setStatusRaw, setTableRaw, setWaiterRaw].map(reset);

  const state = useLoad<OrderList>(ordersQuery({ from, to, status, table, waiter, page }));
  const staff = useLoad<{ id: string; name: string }[]>("/waiter/staff");
  const names: Record<string, string> = Object.fromEntries((staff.data ?? []).map((w) => [w.id, w.name]));
  const waiterOf = (o: Order) => (o.waiter_id ? names[o.waiter_id] ?? "–" : "Tablet / QR");
  const includesToday = (!from || from <= today) && (!to || to >= today);
  const multiDay = from !== to || !from;
  const opened = state.data?.items.find((o) => o.id === openId) ?? null;
  const filtered = status || table || waiter || from !== today || to !== today;

  const filters = (
    <div className="flex animate-enter flex-col gap-3 rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4">
      <div role="radiogroup" aria-label="Statusi" className="scroll-thin -mx-1 flex gap-1.5 overflow-x-auto px-1">
        {STATUSES.map((s) => {
          const on = status === s.id;
          return (
            <button
              key={s.id}
              role="radio"
              aria-checked={on}
              onClick={() => setStatus(s.id)}
              className={`inline-flex h-9 flex-none items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors ${
                on ? "border-tablio-ink bg-tablio-ink text-tablio-on" : "border-tablio-line bg-tablio-card text-tablio-muted hover:border-tablio-line-strong hover:text-tablio-ink"
              }`}
            >
              {s.id && <span className={`h-2 w-2 rounded-full ${STATUS_DOT[s.id]}`} aria-hidden="true" />}
              {s.label}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <Field label="Nga data">
          <input type="date" className={input} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Deri më">
          <input type="date" className={input} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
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
        <div className="col-span-2 flex items-end md:col-span-1">
          <button
            disabled={!filtered}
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
    </div>
  );

  return (
    <Page
      title="Porositë"
      sub={state.data ? `${state.data.total} porosi${multiDay ? "" : from === today ? " sot" : ` më ${dateShort(from + "T12:00:00")}`}` : "Historiku i porosive"}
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
              <div className="overflow-hidden rounded-[18px] border border-tablio-line/70 bg-tablio-card max-md:border-0 max-md:bg-transparent">
                <div
                  className="hidden grid-cols-[110px_80px_70px_140px_minmax(0,1fr)_140px_100px] gap-3 border-b border-tablio-line/70 px-5 py-3 label-caps text-tablio-faint md:grid"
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
                    <OrderRow key={o.id} o={o} waiter={waiterOf(o)} withDate={multiDay} selected={openId === o.id} onOpen={() => setOpenId(o.id)} />
                  ))}
                </ul>
              </div>
              <nav aria-label="Faqet" className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[15px] text-tablio-muted tabular-nums">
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
      {opened && (
        <Drawer label={`Porosia ${shortId(opened.id)}`} onClose={() => setOpenId(null)} width="max-w-[480px]">
          <OrderDetail o={opened} waiter={waiterOf(opened)} />
        </Drawer>
      )}
    </Page>
  );
}

function StatusChip({ status }: { status: string }) {
  const st = ORDER_STATUS[status] ?? { label: status, pill: "bg-tablio-chip text-tablio-ink" };
  return (
    <Pill className={`${st.pill} inline-flex items-center gap-1.5`}>
      <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status] ?? "bg-tablio-faint"}`} aria-hidden="true" />
      {st.label}
    </Pill>
  );
}

function OrderRow({ o, waiter, withDate, selected, onOpen }: { o: Order; waiter: string; withDate: boolean; selected: boolean; onOpen: () => void }) {
  const voided = o.status === "voided";
  const total = money(orderTotal(o));
  return (
    <li className="border-tablio-line/70 md:border-b md:last:border-b-0 max-md:rounded-[16px] max-md:border max-md:bg-tablio-card">
      <button
        aria-haspopup="dialog"
        aria-label={`Porosia ${shortId(o.id)}, tavolina ${o.table_number ?? "–"}`}
        onClick={onOpen}
        className={`grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 px-4 py-3 text-left text-[15px] transition-colors hover:bg-tablio-chip/50 md:grid-cols-[110px_80px_70px_140px_minmax(0,1fr)_140px_100px] md:items-center md:px-5 ${selected ? "bg-tablio-olive-tint" : ""}`}
      >
        <span className="tabular-nums max-md:font-semibold">
          {hhmm(o.created_at)}
          {withDate && <span className="ml-1.5 text-sm text-tablio-muted">{dateShort(o.created_at)}</span>}
          <span className="ml-2 text-sm font-normal text-tablio-muted md:hidden">
            {shortId(o.id)} · T{o.table_number ?? "–"} · {waiter}
          </span>
        </span>
        <span className="hidden font-mono text-sm text-tablio-muted md:block">{shortId(o.id)}</span>
        <span className="hidden font-semibold md:block">T{o.table_number ?? "–"}</span>
        <span className="hidden truncate md:block">{waiter}</span>
        <span className="col-span-2 truncate text-tablio-muted md:col-span-1 md:text-tablio-ink max-md:order-last">{itemsSummary(o)}</span>
        <span className="max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end md:block">
          <StatusChip status={o.status} />
        </span>
        <span className={`text-right font-semibold tabular-nums max-md:hidden ${voided ? "text-tablio-faint line-through" : ""}`}>{total}</span>
        <span className={`col-span-2 text-right font-semibold tabular-nums md:hidden max-md:order-last ${voided ? "text-tablio-faint line-through" : ""}`}>{total}</span>
      </button>
    </li>
  );
}

function OrderDetail({ o, waiter }: { o: Order; waiter: string }) {
  const km = kitchenMin(o);
  const steps: [string, string | null | undefined][] = [
    ["Krijuar", o.created_at],
    ["Në përgatitje", o.preparing_at],
    ["Gati", o.ready_at],
    ["Shërbyer", o.served_at],
  ];
  const voided = o.status === "voided";
  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-2 pr-10">
        <h2 className="flex flex-wrap items-center gap-3 font-serif text-2xl font-medium tracking-[-0.015em]">
          Porosia {shortId(o.id)} <StatusChip status={o.status} />
        </h2>
        <p className="text-[15px] text-tablio-muted">
          Tavolina {o.table_number ?? "–"} · {waiter} · {dateShort(o.created_at)}, {hhmm(o.created_at)}
          {o.deliver_at && ` · për ${dateShort(o.deliver_at)}, ${hhmm(o.deliver_at)}`}
          {PAYMENT[o.payment_method ?? ""] && ` · ${PAYMENT[o.payment_method ?? ""]}`}
        </p>
      </header>

      <section aria-label="Artikujt">
        <h3 className="label-caps mb-2 text-tablio-faint">Artikujt</h3>
        <ul className="flex flex-col divide-y divide-tablio-line/70">
          {o.items.map((i) => (
            <li key={i.id} className="flex justify-between gap-3 py-2.5 text-[15px]">
              <span className="min-w-0">
                <b className="font-medium">
                  {i.quantity}× {i.name ?? "Artikull"}
                </b>
                {i.size && <span className="text-tablio-muted"> · {i.size}</span>}
                {!!i.addons?.length && <span className="block text-sm text-tablio-muted">+ {i.addons.map((a) => a.name).join(", ")}</span>}
                {i.special_instructions && <span className="block text-sm italic text-tablio-muted">“{i.special_instructions}”</span>}
              </span>
              <span className="flex-none tabular-nums">{money(i.subtotal)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 flex items-baseline justify-between border-t border-tablio-line pt-3">
          <span className="text-tablio-muted">Totali</span>
          <b className={`font-serif text-2xl font-medium tabular-nums ${voided ? "text-tablio-faint line-through" : ""}`} data-testid="order-total">
            {money(orderTotal(o))}
          </b>
        </p>
        {o.notes && <p className="mt-3 rounded-xl bg-tablio-chip/60 p-3 text-sm">Shënim: {o.notes}</p>}
      </section>

      <section aria-label="Koha">
        <h3 className="label-caps mb-3 text-tablio-faint">Koha</h3>
        <ol className="flex flex-col">
          {steps.map(([label, at], n) => (
            <li key={label} className="relative flex gap-3 pb-4 last:pb-0">
              {n < steps.length - 1 && <span className={`absolute left-[5px] top-4 h-full w-px ${steps[n + 1][1] ? "bg-tablio-olive" : "bg-tablio-line"}`} aria-hidden="true" />}
              <span className={`relative mt-1.5 h-[11px] w-[11px] flex-none rounded-full border-2 ${at ? "border-tablio-olive bg-tablio-olive" : "border-tablio-line-strong bg-tablio-card"}`} aria-hidden="true" />
              <span className={`flex-1 ${at ? "" : "text-tablio-faint"}`}>{label}</span>
              <span className="tabular-nums text-tablio-muted">{at ? hhmm(at) : "–"}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 flex justify-between rounded-xl bg-tablio-chip/60 px-3 py-2.5 text-[15px]">
          <span className="text-tablio-muted">Koha e kuzhinës</span>
          <b className="tabular-nums">{km === null ? "–" : `${km} min`}</b>
        </p>
      </section>
    </div>
  );
}
