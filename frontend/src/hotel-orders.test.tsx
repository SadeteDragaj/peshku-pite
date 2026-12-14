/* Hotel orders on the staff screens: scheduled delivery and what to collect at the door – and
 * restaurant orders, which show neither. */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KdsBoard from "./features/kds/KdsBoard";
import OrderCard from "./features/kds/OrderCard";
import { useKdsStore } from "./features/kds/kdsStore";
import { isUpcoming } from "./features/kds/schedule";
import type { Order } from "./features/kds/types";
import { dayLabel, hhmm } from "./features/staff/kit";
import type { FloorTable } from "./features/staff/types";
import { notices } from "./features/waiter/feed";
import TableDetail from "./features/waiter/TableDetail";

const NOW = Date.parse("2026-12-14T21:00:00Z");
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const order = (over: Partial<Order> = {}): Order => ({
  id: "o-1",
  table_id: "r412",
  table_number: 412,
  status: "pending",
  notes: "",
  created_at: at(-120),
  updated_at: at(-120),
  items: [{ id: "i1", menu_item_id: "m", name: "Omëletë", station: "kitchen", quantity: 2, unit_price: 6, subtotal: 12, special_instructions: "" }],
  ...over,
});
/** Ordered two hours ago, for delivery in `min` minutes; the kitchen starts 30 minutes before. */
const scheduled = (min: number, over: Partial<Order> = {}) => order({ deliver_at: at(min), start_at: at(min - 30), payment_method: "room", ...over });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("schedule", () => {
  it("waits until the kitchen has to start, and never for a restaurant order", () => {
    expect(isUpcoming(scheduled(600), NOW)).toBe(true);
    expect(isUpcoming(scheduled(20), NOW)).toBe(false);
    expect(isUpcoming(scheduled(600, { status: "preparing" }), NOW)).toBe(false);
    expect(isUpcoming(order(), NOW)).toBe(false);
  });

  it("names the day", () => {
    const noon = new Date(2026, 11, 14, 12);
    expect(dayLabel(new Date(2026, 11, 14, 23, 30).toISOString(), noon)).toBe("sot");
    expect(dayLabel(new Date(2026, 11, 15, 0, 30).toISOString(), noon)).toBe("nesër");
    expect(dayLabel(new Date(2026, 11, 16, 7, 30).toISOString(), noon)).toBe("16.12");
  });
});

describe("kitchen ticket", () => {
  it("counts from when the kitchen had to start and says when to deliver and what to collect", () => {
    render(<OrderCard order={scheduled(20, { payment_method: "door" })} now={NOW} onUpdateStatus={() => {}} />);
    expect(screen.getByText("10 min")).toBeTruthy();
    expect(screen.getByText(`Për ${hhmm(at(20))}`)).toBeTruthy();
    expect(screen.getByText("Merr pagesën në para")).toBeTruthy();
  });

  it("shows neither for a restaurant order", () => {
    render(<OrderCard order={order()} now={NOW} onUpdateStatus={() => {}} />);
    expect(screen.getByText("120 min")).toBeTruthy();
    expect(screen.queryByText(/^Për /)).toBeNull();
    expect(screen.queryByText(/Merr pagesën/)).toBeNull();
  });
});

describe("kitchen board", () => {
  it("keeps tomorrow's order under “Më vonë” and turns it into a new ticket when it is due", async () => {
    class FakeSocket {
      readyState = 0;
      send() {}
      close() {}
      addEventListener() {}
      removeEventListener() {}
    }
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ items: [], pages: 1 }), { status: 500 }))));
    useKdsStore.setState({ orders: { "o-1": scheduled(40) }, loaded: true, completed: [] });
    render(
      <MemoryRouter>
        <KdsBoard />
      </MemoryRouter>,
    );
    const later = screen.getByRole("region", { name: "Më vonë" });
    expect(within(later).getByText(hhmm(at(40)))).toBeTruthy();
    expect(screen.queryByTestId("ticket")).toBeNull();

    await act(async () => void (await vi.advanceTimersByTimeAsync(11 * 60_000)));
    expect(screen.queryByRole("region", { name: "Më vonë" })).toBeNull();
    const ticket = screen.getByTestId("ticket");
    expect(within(ticket).getByText("E re")).toBeTruthy(); // announced when due
  });

  it("lets the kitchen start one early", async () => {
    const { Later } = await import("./features/kds/KdsBoard");
    const start = vi.fn();
    render(<Later orders={[scheduled(600)]} station="all" canPrep onStart={start} />);
    fireEvent.click(screen.getByRole("button", { name: "Fillo tani T412" }));
    expect(start).toHaveBeenCalledWith("o-1");
  });
});

describe("waiter", () => {
  const room = (orders: Order[]): FloorTable => ({
    id: "r412", number: 412, seats: 2, guests: null, zone_id: null, zone_name: "Kati 4", waiter_id: null, waiter_name: "", waiter_initials: "",
    state: "ready", since: at(-1), seated_at: at(-120), total: 0, orders, requests: [], ordering_paused: false, rating: null,
  });

  it("is told what to collect when taking the food out", () => {
    const ready = (pay: string) => notices([room([order({ status: "ready", ready_at: at(-1), payment_method: pay })])])[0].detail;
    expect(ready("card")).toBe("2× Omëletë · Merr pagesën me kartë");
    expect(ready("room")).toBe("2× Omëletë");
    expect(ready("")).toBe("2× Omëletë");
  });

  it("sees delivery time and amount on the room", () => {
    const can = { place: true, serve: true, void: false, reassign: false };
    const t = room([scheduled(20, { status: "ready", payment_method: "door" })]);
    render(<TableDetail table={t} floor={[t]} meId="ana" can={can} onChanged={() => {}} />);
    const line = screen.getByText(/Dorëzo sot në/);
    expect(line.textContent).toContain(hhmm(at(20)));
    expect(line.textContent).toMatch(/Merr pagesën në para: .*12/);
  });
});
