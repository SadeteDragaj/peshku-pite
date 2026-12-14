/* One table, as a bottom sheet on the phone: guests and since when, guest requests, the orders
 * round by round with their notes, the total, and four big actions – Shto porosi, Shërbyer,
 * Zhvendos (move / merge), Mbyll (with the payment method). A free table asks how many sat down. */

import { useState } from "react";
import { api } from "../../lib/api";
import { toMs } from "../../lib/time";
import { COLLECT } from "../kds/schedule";
import type { Order } from "../kds/types";
import { ICON, Icon } from "../staff/chrome";
import { ORDER_STATUS, Pill, TABLE_STATE, attempt, btn, dayLabel, hhmm, money, shortId, toast } from "../staff/kit";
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
  const [closing, setClosing] = useState(false);
  const [split, setSplit] = useState<Order | null>(null);
  const [waiters, setWaiters] = useState<WaiterBrief[] | null>(null);
  const billAsked = t.requests.find((r) => r.kind === "bill");
  const [pay, setPay] = useState<"cash" | "card" | "">(billAsked?.payment_method || "");
  const [guests, setGuests] = useState<number>(t.guests ?? Math.min(2, t.seats || 2));
  const st = TABLE_STATE[t.state];
  const open = unfinished(t);
  const toServe = readyItems(t);
  const free = t.state === "free";
  const orders = [...t.orders].sort((a, b) => toMs(a.created_at) - toMs(b.created_at));
  const run = (fn: () => Promise<unknown>, ok?: string) => attempt(fn, ok).then((done) => (done && onChanged(), done));
  const seatedAt = t.seated_at ?? t.since;

  return (
    <div className="flex h-full min-h-0 flex-col bg-tablio-card" data-testid="table-detail">
      <header className="flex flex-none items-start gap-3 px-5 pb-4 pt-3">
        <div className="min-w-0 flex-1">
          <p className="label-caps text-tablio-faint">{t.zone_name || "Salla"}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
            <h2 className="font-serif text-[34px] font-medium leading-none tracking-[-0.03em]">Tavolina {t.number}</h2>
            <Pill className={st.pill}>{st.label}</Pill>
            {t.ordering_paused && <Pill className="bg-status-alert-tint text-status-alert-deep">Porositë të ndaluara</Pill>}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-tablio-muted">
            <span className="flex items-center gap-1.5">
              <Icon d={ICON.guests} size={16} />
              {free ? `${t.seats} vende` : t.guests ? `${t.guests} mysafirë` : `${t.seats} vende`}
            </span>
            {!free && seatedAt && (
              <span className="flex items-center gap-1.5">
                <Icon d={ICON.clock} size={16} />
                ulur {hhmm(seatedAt)}
              </span>
            )}
            {t.waiter_name && (
              <span className="flex items-center gap-1.5">
                <Icon d={ICON.person} size={16} />
                {t.waiter_name}
                {t.waiter_id === meId && " (ju)"}
              </span>
            )}
          </div>
        </div>
        {onClose && (
          <button onClick={onClose} className="hidden h-10 w-10 flex-none items-center justify-center rounded-full text-tablio-muted hover:bg-tablio-chip lg:flex" aria-label="Mbyll detajet">
            ×
          </button>
        )}
      </header>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-t border-tablio-line/70 px-5 py-4">
        {t.requests.map((r) => (
          <div key={r.id} className={`flex items-center gap-3 rounded-[14px] p-3 ${r.kind === "bill" ? "bg-status-bill-tint text-status-bill-deep" : "bg-status-alert-tint text-status-alert-deep"}`}>
            <span className="flex-1 text-[15px] font-semibold">
              {NOTICE_TEXT[r.kind as keyof typeof NOTICE_TEXT]}
              {r.kind === "bill" && r.payment_method && ` · ${r.payment_method === "cash" ? "para" : "kartë"}`}
              {r.acknowledged_by && <span className="block text-xs font-normal opacity-80">E mori {r.acknowledged_name || "dikush"}</span>}
            </span>
            {!r.acknowledged_by && (
              <button className="h-9 rounded-full bg-tablio-card px-3.5 text-sm font-semibold text-tablio-ink" onClick={() => void run(() => api.post(`/waiter/requests/${r.id}/ack`, {}))}>
                E mora
              </button>
            )}
            <button className="h-9 rounded-full bg-tablio-ink px-3.5 text-sm font-semibold text-tablio-card" onClick={() => void run(() => api.post(`/waiter/requests/${r.id}/done`, {}))}>
              Kryer
            </button>
          </div>
        ))}

        {free && (
          <div className="flex flex-col gap-3 rounded-[18px] bg-tablio-chip/60 p-4">
            <p className="font-semibold">Sa mysafirë u ulën?</p>
            <div className="flex items-center gap-3">
              <button aria-label="Më pak" onClick={() => setGuests(Math.max(1, guests - 1))} className="flex h-12 w-12 items-center justify-center rounded-full border border-tablio-line bg-tablio-card text-xl">
                −
              </button>
              <span className="w-10 text-center font-serif text-3xl font-medium tabular-nums" data-testid="guest-count">
                {guests}
              </span>
              <button aria-label="Më shumë" onClick={() => setGuests(Math.min(99, guests + 1))} className="flex h-12 w-12 items-center justify-center rounded-full border border-tablio-line bg-tablio-card text-xl">
                +
              </button>
              <button
                className="ml-auto h-12 flex-1 rounded-full bg-tablio-olive px-5 font-semibold text-tablio-olive-ink"
                onClick={() => void run(() => api.post(`/waiter/tables/${t.id}/seat`, { guests }), `T${t.number}: ${guests} mysafirë u ulën`)}
              >
                Ulën
              </button>
            </div>
          </div>
        )}

        {!free && orders.length === 0 && <p className="py-6 text-center text-tablio-muted">S'ka porosi ende në këtë tavolinë.</p>}
        {orders.map((o, i) => (
          <section key={o.id} className="animate-enter rounded-[16px] border border-tablio-line/70" aria-label={`Raundi ${i + 1}`}>
            <header className="flex items-center gap-2 px-3.5 pb-1 pt-3">
              <span className="label-caps text-tablio-muted">Raundi {i + 1}</span>
              <span className="text-xs text-tablio-faint">
                {hhmm(o.created_at)} · {shortId(o.id)}
              </span>
              <span className="flex-1" />
              <Pill className={ORDER_STATUS[o.status]?.pill ?? ""}>{ORDER_STATUS[o.status]?.label ?? o.status}</Pill>
            </header>
            <ul className="px-3.5 py-2">
              {o.items.map((it) => (
                <li key={it.id} className="flex gap-2 py-1 text-[15px]">
                  <span className="w-7 font-semibold tabular-nums">{it.quantity}×</span>
                  <span className="min-w-0 flex-1">
                    {it.name}
                    {(it.size || it.addons?.length) && <span className="block text-xs text-tablio-muted">{[it.size, ...(it.addons ?? []).map((a) => a.name)].filter(Boolean).join(" · ")}</span>}
                    {it.special_instructions && <span className="mt-0.5 block text-xs font-semibold text-status-preparing-deep">“{it.special_instructions}”</span>}
                  </span>
                  <span className="tabular-nums text-tablio-muted">{money(it.subtotal)}</span>
                </li>
              ))}
            </ul>
            {(o.deliver_at || COLLECT[o.payment_method ?? ""]) && (
              <p className="mx-3.5 mb-3 text-sm font-semibold text-tablio-ink">
                {[
                  o.deliver_at && `Dorëzo ${dayLabel(o.deliver_at)} në ${hhmm(o.deliver_at)}`,
                  COLLECT[o.payment_method ?? ""] && `${COLLECT[o.payment_method ?? ""]}: ${money(o.items.reduce((s, i) => s + i.subtotal, 0))}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
            {o.notes && <p className="mx-3.5 mb-3 rounded-[10px] bg-status-preparing-tint px-3 py-2 text-sm text-status-preparing-deep">Shënim: {o.notes}</p>}
            {(can.void || (o.status === "ready" && can.serve)) && o.status !== "served" && (
              <footer className="flex flex-wrap gap-2 border-t border-tablio-line/70 px-3.5 py-2">
                {o.status === "ready" && can.serve && (
                  <button className={`${btn.outline} h-9 rounded-full text-sm`} onClick={() => void run(() => api.post(`/waiter/orders/${o.id}/close`, { void: false }), "U shënua e shërbyer")}>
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
                    className={`${btn.ghost} h-9 text-sm text-status-alert-deep`}
                    onClick={() => window.confirm(`Ta anuloj porosinë ${shortId(o.id)}?`) && void run(() => api.post(`/waiter/orders/${o.id}/close`, { void: true }), "Porosia u anulua")}
                  >
                    Anulo
                  </button>
                )}
              </footer>
            )}
          </section>
        ))}

        {t.rating !== null && (
          <p className="text-sm text-tablio-muted">
            Vlerësimi i mysafirëve: {"★".repeat(t.rating)}
            {"☆".repeat(5 - t.rating)}
          </p>
        )}

        {can.reassign && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-tablio-muted">Kamarieri:</span>
            {waiters === null ? (
              <button className={`${btn.ghost} h-9 text-sm`} onClick={() => api.get<WaiterBrief[]>("/waiter/staff").then(setWaiters, () => setWaiters([]))}>
                {t.waiter_name || "Pa caktuar"} · Ndrysho
              </button>
            ) : (
              <select
                aria-label="Kamarieri i tavolinës"
                className="h-10 rounded-full border border-tablio-line bg-tablio-card px-3"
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

      <footer className="flex flex-none flex-col gap-3 border-t border-tablio-line/70 bg-tablio-card px-5 pb-[max(16px,env(safe-area-inset-bottom))] pt-4">
        <div className="flex items-baseline justify-between">
          <span className="label-caps text-tablio-faint">Totali</span>
          <span className="font-serif text-[30px] font-medium leading-none tracking-[-0.02em] tabular-nums" data-testid="table-total">
            {money(t.total)}
          </span>
        </div>
        {closing ? (
          <div className="flex animate-enter flex-col gap-2" role="group" aria-label="Mbyll tavolinën">
            <div role="radiogroup" aria-label="Pagesa" className="grid grid-cols-2 gap-1 rounded-full bg-tablio-chip p-1">
              {(
                [
                  ["cash", "Para në dorë"],
                  ["card", "Kartë"],
                ] as const
              ).map(([k, label]) => (
                <button key={k} role="radio" aria-checked={pay === k} onClick={() => setPay(k)} className={`h-11 rounded-full text-sm font-semibold ${pay === k ? "bg-tablio-card text-tablio-ink shadow-soft" : "text-tablio-muted"}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-[1fr_2fr] gap-2">
              <button className="h-14 rounded-[16px] border border-tablio-line font-semibold" onClick={() => setClosing(false)}>
                Kthehu
              </button>
              <button
                className="h-14 rounded-[16px] bg-tablio-ink text-[17px] font-semibold text-tablio-card disabled:opacity-40"
                disabled={open.length > 0}
                onClick={() =>
                  void run(() => api.post(`/waiter/tables/${t.id}/close`, { payment_method: pay }), `T${t.number} u mbyll · ${money(t.total)}`).then((ok) => {
                    if (ok) {
                      setClosing(false);
                      onClose?.();
                    }
                  })
                }
              >
                Paguar · {money(t.total)}
              </button>
            </div>
            {open.length > 0 && <p className="text-center text-xs text-tablio-muted">Mbyllet kur të gjitha porositë janë shërbyer ({open.length} ende hapur).</p>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <BigButton icon={ICON.plus} label="Shto porosi" tone="primary" disabled={!can.place || t.ordering_paused} onClick={() => setPicker(true)} />
            <BigButton
              icon={ICON.check}
              label={toServe > 0 ? `Shërbyer · ${toServe}` : "Shërbyer"}
              tone={toServe > 0 ? "ready" : "plain"}
              disabled={!can.serve || toServe === 0}
              onClick={() => void run(() => api.post(`/waiter/tables/${t.id}/serve`, {}), "U shënuan të shërbyera")}
            />
            <BigButton icon={ICON.move} label="Zhvendos" disabled={free || orders.length === 0} onClick={() => setMoving(true)} />
            <BigButton icon={ICON.receipt} label="Mbyll" disabled={free} onClick={() => setClosing(true)} />
          </div>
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
              to.state === "free" ? `Porositë u zhvendosën te T${to.number}` : `T${t.number} u bashkua me T${to.number}`,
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

const TONE = {
  primary: "bg-tablio-olive text-tablio-olive-ink",
  ready: "bg-status-ready text-tablio-on",
  plain: "border border-tablio-line bg-tablio-card text-tablio-ink",
};

function BigButton({ icon, label, onClick, disabled, tone = "plain" }: { icon: string; label: string; onClick: () => void; disabled?: boolean; tone?: keyof typeof TONE }) {
  return (
    <button onClick={onClick} disabled={disabled} className={`flex h-[60px] items-center justify-center gap-2.5 rounded-[16px] text-[16px] font-semibold transition-[transform,opacity] duration-200 active:scale-[0.98] disabled:opacity-35 ${TONE[tone]}`}>
      <Icon d={icon} size={20} />
      {label}
    </button>
  );
}

function MoveTable({ from, floor, onPick, onCancel }: { from: FloorTable; floor: FloorTable[]; onPick: (t: FloorTable) => void; onCancel: () => void }) {
  const others = floor.filter((x) => x.id !== from.id).sort((a, b) => a.number - b.number);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCancel}>
      <div role="dialog" aria-label="Lëviz ose bashko" onClick={(e) => e.stopPropagation()} className="w-full animate-sheet-up rounded-t-[28px] bg-tablio-card p-5 shadow-lift sm:max-w-lg sm:rounded-[20px]">
        <h3 className="font-serif text-xl font-medium tracking-[-0.015em]">Ku ta zhvendos T{from.number}?</h3>
        <p className="mt-1 text-sm text-guest-muted">Tavolinë e lirë = lëvizje. Tavolinë me mysafirë = bashkim në një llogari.</p>
        <div className="mt-4 grid max-h-[50vh] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
          {others.map((x) => (
            <button key={x.id} onClick={() => onPick(x)} className={`flex h-16 flex-col items-center justify-center rounded-[14px] ${TABLE_STATE[x.state].tile}`}>
              <span className="font-serif tracking-[-0.015em] text-xl font-medium">{x.number}</span>
              <span className="text-[11px] font-semibold">{x.state === "free" ? "E lirë" : "Bashko"}</span>
            </button>
          ))}
        </div>
        <button onClick={onCancel} className={`${btn.outline} mt-4 h-12 w-full rounded-full`}>
          Anulo
        </button>
      </div>
    </div>
  );
}
