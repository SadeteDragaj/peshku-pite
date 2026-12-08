/* Modal to split an order's items into two groups. */

import { useState } from "react";
import type { Order } from "../kds/types";

interface Props {
  order: Order;
  onConfirm: (orderId: string, splits: string[][]) => void;
  onCancel: () => void;
}

export default function SplitBillModal({ order, onConfirm, onCancel }: Props) {
  // Each item starts in group A (0). Toggle to group B (1).
  const [groups, setGroups] = useState<Record<string, number>>(
    Object.fromEntries(order.items.map((item) => [item.id, 0]))
  );

  const toggle = (itemId: string) =>
    setGroups((g) => ({ ...g, [itemId]: g[itemId] === 0 ? 1 : 0 }));

  const groupA = order.items.filter((i) => groups[i.id] === 0);
  const groupB = order.items.filter((i) => groups[i.id] === 1);

  const totalA = groupA.reduce((s, i) => s + i.subtotal, 0);
  const totalB = groupB.reduce((s, i) => s + i.subtotal, 0);

  const canConfirm = groupA.length > 0 && groupB.length > 0;

  const handleConfirm = () => {
    onConfirm(order.id, [
      groupA.map((i) => i.id),
      groupB.map((i) => i.id),
    ]);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3">
      <div className="w-full max-w-md max-h-[calc(100dvh-24px)] overflow-y-auto rounded-[20px] bg-tablio-card p-5 shadow-lift sm:p-6">
        <h3 className="mb-1 font-serif text-xl font-medium tracking-[-0.015em]">
          Ndaj llogarinë · #{order.id.slice(0, 8)}
        </h3>
        <p className="mb-4 text-sm text-tablio-muted">Prekni një artikull për ta kaluar në llogarinë tjetër.</p>

        <div className="grid grid-cols-2 gap-4 mb-4">
          {/* Group A */}
          <div>
            <h4 className="label-caps mb-2 text-status-new-deep">
              Llogaria A – €{totalA.toFixed(2)}
            </h4>
            {groupA.map((item) => (
              <button
                key={item.id}
                onClick={() => toggle(item.id)}
                className="mb-1.5 block w-full rounded-lg border border-tablio-line p-2 text-left text-sm transition-colors hover:bg-status-new-tint"
              >
                {item.quantity}× {item.name || item.menu_item_id}
                <span className="float-right text-tablio-faint">€{item.subtotal.toFixed(2)}</span>
              </button>
            ))}
          </div>

          {/* Group B */}
          <div>
            <h4 className="label-caps mb-2 text-status-bill-deep">
              Llogaria B – €{totalB.toFixed(2)}
            </h4>
            {groupB.map((item) => (
              <button
                key={item.id}
                onClick={() => toggle(item.id)}
                className="mb-1.5 block w-full rounded-lg border border-tablio-line p-2 text-left text-sm transition-colors hover:bg-status-bill-tint"
              >
                {item.quantity}× {item.name || item.menu_item_id}
                <span className="float-right text-tablio-faint">€{item.subtotal.toFixed(2)}</span>
              </button>
            ))}
            {groupB.length === 0 && (
              <p className="text-xs italic text-tablio-faint">Kalojini artikujt këtu</p>
            )}
          </div>
        </div>

        <div className="flex gap-2 justify-end">
          <button onClick={onCancel} className="h-11 rounded-lg border border-tablio-line px-4 text-sm font-semibold hover:bg-tablio-chip">
            Anulo
          </button>
          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className="h-11 rounded-lg bg-tablio-olive px-5 text-sm font-semibold text-tablio-olive-ink hover:brightness-110 disabled:opacity-40"
          >
            Ndaj
          </button>
        </div>
      </div>
    </div>
  );
}
