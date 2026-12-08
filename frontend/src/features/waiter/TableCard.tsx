/* Table detail: active orders with Serve / Void / Split, total, and transfer. */

import { useState } from "react";
import { api } from "../../lib/api";
import type { TableOverview, WaiterBrief } from "./types";

interface Props {
  table: TableOverview;
  onTransfer: (tableId: string, targetWaiterId: string) => void;
  onCloseOrder: (orderId: string, voidOrder: boolean) => void;
  onSplitBill: (orderId: string) => void;
  /** Voiding orders and handing tables to someone else is for owners and managers */
  canManage?: boolean;
}

const STATUS: Record<string, { label: string; dot: string }> = {
  pending: { label: "Dërguar", dot: "bg-guest-faint" },
  preparing: { label: "Në përgatitje", dot: "bg-status-preparing" },
  ready: { label: "Gati", dot: "bg-status-ready" },
};

export default function TableCard({ table, onTransfer, onCloseOrder, onSplitBill, canManage = true }: Props) {
  const [showTransfer, setShowTransfer] = useState(false);
  const [targetWaiter, setTargetWaiter] = useState("");
  const [waiters, setWaiters] = useState<WaiterBrief[]>([]);

  const openTransfer = () => {
    setShowTransfer(true);
    api.get<WaiterBrief[]>("/waiter/staff").then(setWaiters, () => setWaiters([]));
  };

  const handleTransfer = () => {
    if (targetWaiter) {
      onTransfer(table.id, targetWaiter);
      setShowTransfer(false);
      setTargetWaiter("");
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-[20px] border border-guest-line bg-tablio-card p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-baseline gap-2">
          <span className="font-serif tracking-[-0.015em] text-2xl font-medium">Tavolina {table.number}</span>
          <span className="text-sm text-guest-muted">
            {table.seats} vende{table.assigned_waiter_name && ` · ${table.assigned_waiter_name}`}
          </span>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
            table.occupied ? "bg-guest-warn-tint text-guest-warn" : "bg-guest-chip text-guest-muted"
          }`}
        >
          {table.occupied ? "E zënë" : "E lirë"}
        </span>
      </div>

      {table.active_orders.length > 0 ? (
        <div className="flex flex-col gap-2">
          {table.active_orders.map((order) => (
            <div key={order.id} className="rounded-xl border border-guest-line bg-guest-bg p-3 text-sm">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold">
                  <span className={`h-2.5 w-2.5 rounded-full ${STATUS[order.status]?.dot ?? "bg-guest-line"}`} />
                  {STATUS[order.status]?.label ?? order.status}
                </span>
                <span className="text-xs text-guest-faint">#{order.id.slice(0, 6)}</span>
              </div>
              <ul className="mb-2.5 text-guest-ink">
                {order.items.map((item) => (
                  <li key={item.id}>
                    {item.quantity}× {item.name || item.menu_item_id}
                    {item.size && ` · ${item.size}`}
                    {item.special_instructions && <span className="text-guest-warn"> – {item.special_instructions}</span>}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-1.5">
                {order.status === "ready" && (
                  <button
                    onClick={() => onCloseOrder(order.id, false)}
                    className="h-10 rounded-lg bg-guest-ink px-3 text-sm font-semibold text-tablio-on"
                  >
                    Shërbeje
                  </button>
                )}
                {canManage && (
                  <button
                    onClick={() => onCloseOrder(order.id, true)}
                    className="h-10 rounded-lg bg-guest-warn-tint px-3 text-sm font-semibold text-guest-warn"
                  >
                    Anulo
                  </button>
                )}
                {order.items.length > 1 && (
                  <button onClick={() => onSplitBill(order.id)} className="h-10 rounded-lg bg-guest-chip px-3 text-sm font-semibold">
                    Ndaj
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm italic text-guest-faint">S'ka porosi aktive</p>
      )}

      <div className="flex items-center justify-between border-t border-guest-line pt-2 text-sm">
        <span className="font-semibold">Në pritje: €{table.total_pending.toFixed(2)}</span>
        {!canManage ? null : !showTransfer ? (
          <button onClick={openTransfer} className="text-sm font-semibold text-status-new">
            Transfero
          </button>
        ) : (
          <div className="flex items-center gap-1">
            <select
              className="h-9 w-40 rounded-lg border border-guest-line bg-tablio-card px-2 text-sm"
              aria-label="Kujt t'ia kalojë tavolinën"
              value={targetWaiter}
              onChange={(e) => setTargetWaiter(e.target.value)}
            >
              <option value="">Zgjidh kamarierin…</option>
              {waiters
                .filter((w) => w.id !== table.assigned_waiter_id)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
            <button onClick={handleTransfer} className="px-2 text-xs font-semibold text-guest-ink">
              OK
            </button>
            <button onClick={() => setShowTransfer(false)} className="px-1 text-xs text-guest-faint" aria-label="Mbyll">
              ✕
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
