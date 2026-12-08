/* Waiter app (S3): floor plan by zone with guests and time, bottom tabs with a badge, swipe
 * right = "E mora" / left = "Kryer", the table sheet (rounds, notes, total, four big actions)
 * and the shift card's response time. */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import type { FloorTable } from "./features/staff/types";
import { SwipeCard } from "./features/waiter/SwipeCard";
import TableDetail from "./features/waiter/TableDetail";
import WaiterDashboard, { responseTime, since, tileState } from "./features/waiter/WaiterDashboard";

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

beforeAll(() => {
  // jsdom has no PointerEvent: a MouseEvent carries clientX / clientY
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "touch";
      }
    }
    // @ts-expect-error test polyfill
    window.PointerEvent = PE;
  }
});

const T = (over: Partial<FloorTable>): FloorTable => ({
  id: "t",
  number: 1,
  seats: 4,
  guests: null,
  zone_id: null,
  zone_name: "",
  waiter_id: null,
  waiter_name: "",
  waiter_initials: "",
  state: "free",
  since: null,
  seated_at: null,
  total: 0,
  orders: [],
  requests: [],
  ordering_paused: false,
  rating: null,
  ...over,
});

const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
const order = (id: string, status: string, created: string, notes = "") =>
  ({
    id,
    table_id: "t7",
    status,
    notes,
    created_at: created,
    updated_at: created,
    ready_at: status === "ready" ? created : null,
    picked_up_by: null,
    items: [{ id: `${id}-i`, menu_item_id: "m", name: id === "o1" ? "Qebapa" : "Limonadë", quantity: 2, unit_price: 5, subtotal: 10, special_instructions: id === "o1" ? "pa qepë" : "" }],
  }) as unknown as FloorTable["orders"][number];

const ME = { id: "ana", email: "ana@x.al", full_name: "Ana Berisha", role: "waiter", restaurant: { id: "r", slug: "place", name: "Place" }, permissions: ["orders_view", "place_order", "order_serve", "floor", "reports_own"], is_device: false };

class FakeSocket {
  readyState = 0;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  send() {}
  close() {}
}

let posts: { url: string; body: unknown }[] = [];
function stub(floor: FloorTable[]) {
  posts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const path = url.replace(/^\/api/, "").split("?")[0];
      if (init?.method === "POST") {
        posts.push({ url: path, body: init.body ? JSON.parse(init.body as string) : undefined });
        return json({});
      }
      if (path === "/auth/me") return json(ME);
      if (path === "/waiter/floor") return json(floor);
      if (path === "/waiter/me/summary") return json({ revenue: 120, orders: 6, items_sold: 14, tabs: 4, served: 5, table_numbers: [7], by_hour: {}, responses: 3, avg_response_s: 84 });
      return json([]);
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "t");
  setCurrentSlug("place");
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setCurrentSlug(null);
});

describe("helpers", () => {
  it("formats response time and marks tables waiting too long as late", () => {
    expect(responseTime(null)).toBe("–");
    expect(responseTime(42)).toBe("42 sek");
    expect(responseTime(84)).toBe("1:24 min");
    expect(since(38)).toBe("38′");
    expect(since(1458)).toBe("24h 18′");
    const now = Date.now();
    expect(tileState(T({ state: "waiting", since: ago(20) }), now, 15)).toBe("late");
    expect(tileState(T({ state: "waiting", since: ago(5) }), now, 15)).toBe("waiting");
    expect(tileState(T({ state: "calling", since: ago(30) }), now, 15)).toBe("calling");
  });
});

describe("swipe", () => {
  const swipe = (el: HTMLElement, dx: number) => {
    fireEvent.pointerDown(el, { clientX: 100, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 100 + dx / 2, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 100 + dx, clientY: 12, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100 + dx, clientY: 12, pointerId: 1 });
  };

  it("right = take it, left = done, a short drag does nothing", async () => {
    vi.useFakeTimers();
    const right = vi.fn();
    const left = vi.fn();
    render(
      <ul>
        <SwipeCard label="T7" onRight={right} onLeft={left}>
          <p>card</p>
        </SwipeCard>
      </ul>,
    );
    const card = screen.getByRole("group", { name: "T7" });
    swipe(card, 40);
    act(() => void vi.advanceTimersByTime(400));
    expect(right).not.toHaveBeenCalled();
    swipe(card, 140);
    act(() => void vi.advanceTimersByTime(400));
    expect(right).toHaveBeenCalledTimes(1);
    swipe(card, -140);
    act(() => void vi.advanceTimersByTime(400));
    expect(left).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("can't be taken twice: a taken card only swipes to done", () => {
    vi.useFakeTimers();
    const left = vi.fn();
    render(
      <ul>
        <SwipeCard label="T3" onRight={null} onLeft={left}>
          <p>card</p>
        </SwipeCard>
      </ul>,
    );
    const card = screen.getByRole("group", { name: "T3" });
    swipe(card, 160);
    act(() => void vi.advanceTimersByTime(400));
    expect(card.style.transform).toBe("translateX(0px)");
    vi.useRealTimers();
  });
});

describe("table sheet", () => {
  const can = { place: true, serve: true, void: false, reassign: false };

  it("shows orders by round with notes and the total; serve and close are big buttons", async () => {
    stub([]);
    const t = T({ id: "t7", number: 7, state: "ready", guests: 3, seated_at: ago(40), total: 20, orders: [order("o2", "ready", ago(10)), order("o1", "served", ago(35), "Pa kripë")] });
    render(<TableDetail table={t} floor={[t]} meId="ana" can={can} onChanged={() => {}} />);
    const rounds = screen.getAllByRole("region", { name: /Raundi/ });
    expect(rounds).toHaveLength(2);
    expect(within(rounds[0]).getByText("Qebapa")).toBeTruthy(); // oldest first
    expect(within(rounds[0]).getByText("Shënim: Pa kripë")).toBeTruthy();
    expect(within(rounds[0]).getByText("“pa qepë”")).toBeTruthy();
    expect(screen.getByText("3 mysafirë")).toBeTruthy();
    expect(screen.getByTestId("table-total").textContent).toContain("20");
    fireEvent.click(screen.getByRole("button", { name: /Shërbyer · 2/ }));
    await waitFor(() => expect(posts.map((p) => p.url)).toContain("/waiter/tables/t7/serve"));
    fireEvent.click(screen.getByRole("button", { name: "Mbyll" }));
    fireEvent.click(screen.getByRole("radio", { name: "Kartë" }));
    expect((screen.getByRole("button", { name: /Paguar/ }) as HTMLButtonElement).disabled).toBe(true); // a ready order is still open
  });

  it("a free table asks how many guests sat down", async () => {
    stub([]);
    const t = T({ id: "t2", number: 2, seats: 4 });
    render(<TableDetail table={t} floor={[t]} meId="ana" can={can} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Më shumë" }));
    fireEvent.click(screen.getByRole("button", { name: "Më shumë" }));
    expect(screen.getByTestId("guest-count").textContent).toBe("4");
    fireEvent.click(screen.getByRole("button", { name: "Ulën" }));
    await waitFor(() => expect(posts).toContainEqual({ url: "/waiter/tables/t2/seat", body: { guests: 4 } }));
    expect((screen.getByRole("button", { name: "Mbyll" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("waiter screen", () => {
  it("floor by zone with guests and time; tabs with a badge; a table opens as a sheet", async () => {
    stub([
      T({ id: "t1", number: 1, zone_name: "Salla", waiter_id: "ana", state: "calling", since: ago(3), seated_at: ago(30), guests: 2, requests: [{ id: "r1", kind: "waiter", payment_method: "", created_at: ago(3), acknowledged_by: null, acknowledged_name: "", acknowledged_at: null }] }),
      T({ id: "t2", number: 2, zone_name: "Salla" }),
      T({ id: "t5", number: 5, zone_name: "Terasa", waiter_id: "ana", state: "waiting", since: ago(25), seated_at: ago(25), orders: [order("o3", "preparing", ago(25))] }),
    ]);
    render(
      <MemoryRouter initialEntries={["/place/waiter"]}>
        <Routes>
          <Route path="/:slug/waiter" element={<WaiterDashboard />} />
        </Routes>
      </MemoryRouter>,
    );
    const t1 = (await screen.findAllByRole("button", { name: "Tavolina 1: Thërret kamarierin" }))[0];
    expect(t1.dataset.state).toBe("calling");
    expect(within(t1).getByTestId("guests").textContent).toBe("2");
    expect(t1.textContent).toContain("30′");
    expect(screen.getAllByRole("button", { name: "Tavolina 5: Vonohet" })[0].dataset.state).toBe("late");
    expect(screen.getAllByRole("region", { name: "Terasa" }).length).toBeGreaterThan(0);

    const tabs = screen.getByRole("navigation", { name: "Seksionet" });
    expect(within(tabs).getByLabelText("1 të reja")).toBeTruthy();
    fireEvent.click(within(tabs).getByRole("button", { name: /Porositë/ }));
    expect(screen.getByText(/vonohet/)).toBeTruthy();
    fireEvent.click(within(tabs).getByRole("button", { name: /Profili/ }));
    expect((await screen.findAllByTestId("avg-response"))[0].textContent).toBe("1:24 min");

    fireEvent.click(within(tabs).getByRole("button", { name: /Tavolinat/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Tavolina 1: Thërret kamarierin" })[0]);
    expect(screen.getByRole("dialog", { name: "Tavolina 1" })).toBeTruthy();
  });
});
