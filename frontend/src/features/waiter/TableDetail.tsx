/* One table: what was ordered and where it stands, guest requests, total, and what the waiter does
 * next – add an order, serve what's ready, move / merge, close the table with the payment method. */

import { useState } from "react";
import { api } from "../../lib/api";
import { toMs } from "../../lib/time";
import type { Order } from "../kds/types";
import { ORDER_STATUS, Pill, TABLE_STATE, attempt, btn, hhmm, money, shortId, toast } from "../staff/kit";
import type { FloorTable } from "../staff/types";
import { NOTICE_TEXT, readyItems, unfinished } from "./feed";
import OrderPicker from "./OrderPicker";
import SplitBillModal from "./SplitBillModal";
import type { WaiterBrief } from "./types";

interface Props {
  table: FloorTable;
  floor: FloorTable[];
  meId: string | null;
  can: { place: boolean; serve: boolean; void: boolean; reassign: boolean };
  onChanged: () => void;
  onClose?: () => void;
}

export default function TableDetail({ table: t, floor, meId, can, onChanged, onClose }: Props) {
  const [picker, setPicker] = useState(false);
  const [moving, setMoving] = useState(false);
  const [split, setSplit] = useState<Order | null>(null);
  const [waiters, setWaiters] = useState<WaiterBrief[] | null>(null);
  const billAsked = t.requests.find((r) => r.kind === "bill");
  const [pay, setPay] = useState<"cash" | "card" | "">(billAsked?.payment_method || "");
  const st = TABLE_STATE[t.state];
  const open = unfinished(t);
  const toServe = readyItems(t);
  const orders = [...t.orders].sort((a, b) => toMs(a.created_at) - toMs(b.created_at));
  const run = (fn: () => Promise<unknown>, ok?: string) => attempt(fn, ok).then((done) => (done && onChanged(), done));

  const facts = [
    `${t.seats} vende`,
    t.seated_at && `ulur ${hhmm(t.seated_at)}`,
    t.waiter_name && `${t.waiter_name}${t.waiter_id === meId ? " (ju)" : ""}`,
    orders.length > 0 && `porosia ${shortId(orders[orders.length - 1].id)}`,
  ].filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col bg-tablio-card">
      <header className="flex flex-none items-start gap-3 border-b border-guest-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <h2 className="font-serif tracking-[-0.015em] text-3xl font-medium">T{t.number}</h2>
            <Pill className={st.pill}>{st.label}</Pill>
            {t.ordering_paused && <Pill className="bg-status-alert-tint text-status-alert">Porositë të ndaluara</Pill>}
          </div>
          <p className="mt-1 text-sm text-guest-muted">{facts.join(" · ")}</p>
        </div>
        {onClose && (
          <button onClick={onClose} className={`${btn.ghost} h-11`} aria-label="Mbyll detajet">
            Mbyll
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
        {t.requests.map((r) => (
          <div key={r.id} className="flex items-center gap-3 rounded-xl bg-guest-bg p-3">
            <span className="flex-1 text-[15px] font-semibold">
              {NOTICE_TEXT[r.kind as keyof typeof NOTICE_TEXT]}
              {r.kind === "bill" && r.payment_method && ` · ${r.payment_method === "cash" ? "para" : "kartë"}`}
              {r.acknowledged_by && <span className="block text-xs font-normal text-guest-muted">E mori {r.acknowledged_name || "dikush"}</span>}
            </span>
            {!r.acknowledged_by && (
              <button className={`${btn.outline} h-10 text-sm`} onClick={() => void run(() => api.post(`/waiter/requests/${r.id}/ack`, {}))}>
                E mora
              </button>
            )}
            <button className={`${btn.dark} h-10 text-sm`} onClick={() => void run(() => api.post(`/waiter/requests/${r.id}/done`, {}))}>
              U krye
            </button>
          </div>
        ))}

        {orders.length === 0 && <p className="py-6 text-center text-guest-muted">S'ka porosi ende në këtë tavolinë.</p>}
        {orders.map((o) => (
          <section key={o.id} className="rounded-xl border border-guest-line">
            <header className="flex items-center gap-2 border-b border-guest-line px-3 py-2 text-sm">
              <span className="font-semibold">{shortId(o.id)}</span>
              <span className="text-guest-muted">{hhmm(o.created_at)}</span>
              <span className="flex-1" />
              <Pill className={ORDER_STATUS[o.status]?.pill ?? ""}>{ORDER_STATUS[o.status]?.label ?? o.status}</Pill>
            </header>
            <ul className="px-3 py-2">
              {o.items.map((i) => (
                <li key={i.id} className="flex gap-2 py-0.5 text-[15px]">
                  <span className="w-7 font-semibold tabular-nums">{i.quantity}×</span>
                  <span className="min-w-0 flex-1">
                    {i.name}
                    {(i.size || i.addons?.length) && (
                      <span className="block text-xs text-guest-muted">{[i.size, ...(i.addons ?? []).map((a) => a.name)].filter(Boolean).join(" · ")}</span>
                    )}
                    {i.special_instructions && <span className="block text-xs font-semibold text-status-preparing-deep">! {i.special_instructions}</span>}
                  </span>
                  <span className="tabular-nums text-guest-muted">{money(i.subtotal)}</span>
                </li>
              ))}
            </ul>
            {(can.void || (o.status === "ready" && can.serve)) && o.status !== "served" && (
              <footer className="flex flex-wrap gap-2 border-t border-guest-line px-3 py-2">
                {o.status === "ready" && can.serve && (
                  <button className={`${btn.outline} h-9 text-sm`} onClick={() => void run(() => api.post(`/waiter/orders/${o.id}/close`, { void: false }), "U shënua e shërbyer")}>
                    Shërbeje
                  </button>
                )}
                {can.void && o.items.length > 1 && (
                  <button className={`${btn.ghost} h-9 text-sm`} onClick={() => setSplit(o)}>
                    Ndaj
                  </button>
                )}
                {can.void && (
                  <button
                    className={`${btn.danger} h-9 text-sm`}
                    onClick={() => window.confirm(`Ta anuloj porosinë ${shortId(o.id)}?`) && void run(() => api.post(`/waiter/orders/${o.id}/close`, { void: true }), "Porosia u anulua")}
                  >
                    Anulo
                  </button>
                )}
              </footer>
            )}
          </section>
        ))}

        {t.rating !== null && <p className="text-sm text-guest-muted">Vlerësimi i mysafirëve: {"★".repeat(t.rating)}{"☆".repeat(5 - t.rating)}</p>}

        {can.reassign && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-guest-muted">Kamarieri:</span>
            {waiters === null ? (
              <button className={`${btn.ghost} h-9 text-sm`} onClick={() => api.get<WaiterBrief[]>("/waiter/staff").then(setWaiters, () => setWaiters([]))}>
                {t.waiter_name || "Pa caktuar"} · Ndrysho
              </button>
            ) : (
              <select
                aria-label="Kamarieri i tavolinës"
                className="h-10 rounded-xl border border-guest-line px-2"
                defaultValue={t.waiter_id ?? ""}
                onChange={(e) => e.target.value && void run(() => api.post(`/waiter/tables/${t.id}/transfer`, { target_waiter_id: e.target.value }), "Tavolina u kalua")}
              >
                <option value="">Zgjidh…</option>
                {waiters.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      <footer className="flex flex-none flex-col gap-2 border-t border-guest-line p-4">
        <div className="flex items-baseline justify-between">
          <span className="font-semibold text-guest-muted">Totali</span>
          <span className="font-serif tracking-[-0.015em] text-2xl font-medium tabular-nums">{money(t.total)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {can.place && (
            <button className={`${btn.outline} h-12`} onClick={() => setPicker(true)} disabled={t.ordering_paused}>
              + Shto porosi
            </button>
          )}
          {t.state === "free" ? (
            <button className={`${btn.outline} h-12`} onClick={() => void run(() => api.post(`/waiter/tables/${t.id}/seat`, {}), `T${t.number}: mysafirët u ulën`)}>
              Ulën mysafirët
            </button>
          ) : (
            <button className={`${btn.outline} h-12`} onClick={() => setMoving(true)} disabled={orders.length === 0}>
              Lëviz / bashko
            </button>
          )}
        </div>
        {toServe > 0 && can.serve ? (
          <button
            className="h-14 rounded-xl bg-status-ready text-lg font-semibold text-tablio-on"
            onClick={() => void run(() => api.post(`/waiter/tables/${t.id}/serve`, {}), "U shënuan të shërbyera")}
          >
            Shëno të shërbyera ({toServe} artikuj)
          </button>
        ) : (
          t.state !== "free" && (
            <>
              <div role="radiogroup" aria-label="Pagesa" className="grid grid-cols-2 gap-1 rounded-xl bg-guest-chip p-1">
                {(
                  [
                    ["cash", "Para"],
                    ["card", "Kartë"],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} role="radio" aria-checked={pay === k} onClick={() => setPay(k)} className={`h-10 rounded-lg text-sm font-semibold ${pay === k ? "bg-tablio-card shadow-sm" : "text-guest-muted"}`}>
                    {label}
                  </button>
                ))}
              </div>
              <button
                disabled={open.length > 0}
                className={`${btn.dark} h-14 text-lg`}
                onClick={() => void run(() => api.post(`/waiter/tables/${t.id}/close`, { payment_method: pay }), `T${t.number} u mbyll · ${money(t.total)}`).then((ok) => ok && onClose?.())}
              >
                Mbyll tavolinën{t.total > 0 && ` · ${money(t.total)} paguar`}
              </button>
              {open.length > 0 && <p className="text-center text-xs text-guest-muted">Mbyllet kur të gjitha porositë janë shërbyer ({open.length} ende hapur).</p>}
            </>
          )
        )}
      </footer>

      {picker && (
        <OrderPicker
          tableId={t.id}
          tableNumber={t.number}
          onClose={() => setPicker(false)}
          onSent={() => {
            setPicker(false);
            onChanged();
            toast(`Porosia për T${t.number} u dërgua në kuzhinë`);
          }}
        />
      )}
      {moving && (
        <MoveTable
          from={t}
          floor={floor}
          onCancel={() => setMoving(false)}
          onPick={(to) =>
            void run(
              () => api.post(`/waiter/tables/${t.id}/move`, { to_table_id: to.id }),
              to.state === "free" ? `Porositë u lëvizën te T${to.number}` : `T${t.number} u bashkua me T${to.number}`,
            ).then((ok) => {
              setMoving(false);
              if (ok) onClose?.();
            })
          }
        />
      )}
      {split && (
        <SplitBillModal
          order={split}
          onCancel={() => setSplit(null)}
          onConfirm={async (orderId, splits) => {
            await run(() => api.post(`/waiter/orders/${orderId}/split-bill`, { splits }), "Llogaria u nda");
            setSplit(null);
          }}
        />
      )}
    </div>
  );
}

function MoveTable({ from, floor, onPick, onCancel }: { from: FloorTable; floor: FloorTable[]; onPick: (t: FloorTable) => void; onCancel: () => void }) {
  const others = floor.filter((x) => x.id !== from.id).sort((a, b) => a.number - b.number);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCancel}>
      <div role="dialog" aria-label="Lëviz ose bashko" onClick={(e) => e.stopPropagation()} className="w-full rounded-t-3xl bg-tablio-card p-5 sm:max-w-lg sm:rounded-xl">
        <h3 className="font-serif tracking-[-0.015em] text-xl font-medium">Ku t'i çoj porositë e T{from.number}?</h3>
        <p className="mt-1 text-sm text-guest-muted">Tavolinë e lirë = lëvizje. Tavolinë me mysafirë = bashkim në një llogari.</p>
        <div className="mt-4 grid max-h-[50vh] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
          {others.map((x) => (
            <button key={x.id} onClick={() => onPick(x)} className={`flex h-16 flex-col items-center justify-center rounded-xl ${TABLE_STATE[x.state].tile}`}>
              <span className="font-serif tracking-[-0.015em] text-xl font-medium">{x.number}</span>
              <span className="text-[11px] font-semibold">{x.state === "free" ? "E lirë" : "Bashko"}</span>
            </button>
          ))}
        </div>
        <button onClick={onCancel} className={`${btn.outline} mt-4 h-12 w-full`}>
          Anulo
        </button>
      </div>
    </div>
  );
}
