/* A column in the KDS grid showing all orders of a given status. */

import type { Order, OrderStatus } from "./types";
import OrderCard from "./OrderCard";

interface Props {
  title: string;
  status: OrderStatus;
  orders: Order[];
  onUpdateStatus: (orderId: string, status: OrderStatus) => void;
}

const HEADER_COLORS: Record<string, string> = {
  pending: "text-kitchen-new",
  preparing: "text-kitchen-preparing",
  ready: "text-kitchen-ready",
};

export default function StatusColumn({ title, status, orders, onUpdateStatus }: Props) {
  return (
    <div className="min-w-[280px] flex-1 rounded-card bg-kitchen-column p-3">
      <h2 className={`mb-3 font-serif text-lg font-medium ${HEADER_COLORS[status] ?? "text-kitchen-ink"}`}>
        {title}{" "}
        <span className="text-sm font-normal text-kitchen-muted">({orders.length})</span>
      </h2>
      <div className="space-y-3">
        {orders.map((order) => (
          <OrderCard key={order.id} order={order} onUpdateStatus={onUpdateStatus} />
        ))}
        {orders.length === 0 && (
          <p className="text-kitchen-muted text-sm italic">No orders</p>
        )}
      </div>
    </div>
  );
}
