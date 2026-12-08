/* Admin reports and order history: KPIs with change vs the previous period, period switching,
 * exports, and the order list's filter query. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import ReportsPage, { change, minutes, rangeText } from "./features/admin/ReportsPage";
import OrdersPage, { ordersQuery } from "./features/admin/OrdersPage";
import type { Report } from "./features/staff/types";
import { money } from "./features/staff/kit";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const me = {
  id: "u",
  email: "o@x.al",
  full_name: "Owner",
  role: "owner",
  restaurant: { id: "r", slug: "place", name: "Place" },
  permissions: ["reports", "orders_view"],
  is_device: false,
};

const report = (period: Report["period"]): Report => ({
  period,
  start: "2026-11-30",
  end: "2026-12-06",
  totals: { revenue: 120, orders: 10, avg_order: 12, kitchen_min: 9 },
  previous: { revenue: 100, orders: 10, avg_order: 10, kitchen_min: 10 },
  series: [
    { label: "2026-11-30", revenue: 20, orders: 2, compare: null, weekend: false },
    { label: "2026-12-05", revenue: 100, orders: 8, compare: null, weekend: true },
  ],
  best_sellers: [{ menu_item_id: "m1", name: "Qebapa", quantity: 12, revenue: 72 }],
  worst_sellers: [{ menu_item_id: "m2", name: "Supë", quantity: 0, revenue: 0 }],
  heatmap: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (d === 4 && h === 20 ? 6 : 0))),
  heatmap_from: "2026-11-30",
  stations: [{ code: "kitchen", name: "Kuzhina", queue: 0, avg_min: 8.5 }],
  by_waiter: [{ waiter_id: "w1", name: "Ana", orders: 10, revenue: 120 }],
});

class FakeSocket {
  readyState = 0;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  send() {}
  close() {}
}

const urls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String(c[0]));

function renderAt(path: string, element: ReactElement) {
  return render(
    <MemoryRouter initialEntries={[`/place/manager/${path}`]}>
      <Routes>
        <Route path={`/:slug/manager/${path}`} element={element} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "t");
  setCurrentSlug("place");
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setCurrentSlug(null);
  cleanup();
});

describe("report helpers", () => {
  it("computes change and formats kitchen time and ranges", () => {
    expect(change(120, 100)).toBeCloseTo(20);
    expect(change(5, 0)).toBeNull();
    expect(change(null, 3)).toBeNull();
    expect(minutes(12.9)).toBe("12:54 min");
    expect(minutes(null)).toBe("–");
    expect(minutes(229.7)).toBe("3 h 50 min");
    expect(rangeText("week", "2026-11-30", "2026-12-06")).toBe("30 nëntor – 6 dhjetor 2026");
    expect(rangeText("month", "2026-12-01", "2026-12-31")).toBe("Dhjetor 2026");
  });
});

describe("ReportsPage", () => {
  it("shows KPIs with change vs the previous period and refetches when the period changes", async () => {
    const fetch = vi.fn((url: string) => {
      if (url.includes("/auth/me")) return json(me);
      const period = (new URL(url, "http://x").searchParams.get("period") ?? "day") as Report["period"];
      return json(report(period));
    });
    vi.stubGlobal("fetch", fetch);
    renderAt("reports", <ReportsPage />);

    expect(await screen.findByRole("region", { name: "Të ardhurat" })).toBeTruthy();
    const deltas = screen.getAllByTestId("delta").map((d) => d.textContent);
    expect(deltas[0]).toContain("▲ 20% nga periudha e kaluar"); // revenue 100 → 120
    expect(deltas[2]).toContain("▲ 20%"); // avg 10 → 12
    expect(deltas[3]).toContain("▼ 10%"); // kitchen 10 → 9 min: faster
    expect(screen.getAllByTestId("delta")[3].className).toContain("status-ready-deep"); // faster is good (sage)
    expect(screen.getByText("Qebapa")).toBeTruthy();
    expect(screen.getByLabelText("e premte, ora 20: 6 porosi")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ditore" }));
    await waitFor(() => expect(urls(fetch).some((u) => u.includes("/manager/reports?period=day"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Javore" }));
    await waitFor(() => expect(urls(fetch).filter((u) => u.includes("/manager/reports?period=week")).length).toBeGreaterThan(1));
  });

  it("downloads the CSV export", async () => {
    const fetch = vi.fn((url: string) => {
      if (url.includes("/auth/me")) return json(me);
      if (url.includes("/export")) return Promise.resolve(new Response("order,date\n", { headers: { "Content-Type": "text/csv" } }));
      return json(report("week"));
    });
    vi.stubGlobal("fetch", fetch);
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(globalThis.URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}); // jsdom can't navigate
    renderAt("reports", <ReportsPage />);

    await screen.findByRole("region", { name: "Të ardhurat" });
    fireEvent.click(screen.getByRole("button", { name: "Eksporto CSV" }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    expect(click).toHaveBeenCalled();
    click.mockRestore();
    expect(urls(fetch).some((u) => /\/manager\/reports\/export\?format=csv&period=week&day=\d{4}-\d{2}-\d{2}/.test(u))).toBe(true);
  });

  it("shows no access on 403", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => (url.includes("/auth/me") ? json(me) : json({ detail: "Forbidden" }, 403))));
    renderAt("reports", <ReportsPage />);
    expect(await screen.findByText("Nuk keni qasje")).toBeTruthy();
  });
});

describe("OrdersPage", () => {
  it("builds the query from the filters", () => {
    const q = ordersQuery({ from: "2026-12-01", to: "2026-12-05", status: "served", table: "7", waiter: "", page: 2 });
    expect(q).toBe("/orders/?page=2&page_size=50&day_from=2026-12-01&day_to=2026-12-05&status=served&table_number=7");
    expect(ordersQuery({ from: "", to: "", status: "", table: "abc", waiter: "w", page: 1 })).toBe("/orders/?page=1&page_size=50&waiter_id=w");
  });

  it("sends table and status filters and shows the empty state", async () => {
    const fetch = vi.fn((url: string) => {
      if (url.includes("/auth/me")) return json(me);
      if (url.includes("/waiter/staff")) return json([{ id: "w1", name: "Ana" }]);
      return json({ items: [], total: 0, page: 1, page_size: 50, pages: 1 });
    });
    vi.stubGlobal("fetch", fetch);
    renderAt("orders", <OrdersPage />);

    expect(await screen.findByText("S'ka porosi")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tavolina"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("radio", { name: "Shërbyer" }));
    expect(screen.getByRole("radio", { name: "Shërbyer" }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() =>
      expect(urls(fetch).some((u) => u.includes("/orders/?") && u.includes("status=served") && u.includes("table_number=7"))).toBe(true),
    );
    expect(screen.getByText("S'ka porosi")).toBeTruthy();
  });

  it("lists orders with waiter names and totals, and opens the details in a drawer", async () => {
    const order = {
      id: "aaaa-bbbb-cccc-1234",
      table_id: "t",
      table_number: 7,
      status: "served",
      notes: "",
      created_at: "2026-12-05T19:00:00Z",
      updated_at: "2026-12-05T19:30:00Z",
      ready_at: "2026-12-05T19:12:00Z",
      waiter_id: "w1",
      items: [
        { id: "i1", menu_item_id: "m", name: "Qebapa", quantity: 2, unit_price: 6, subtotal: 12, special_instructions: "pa qepë", size: "10 copë" },
        { id: "i2", menu_item_id: "n", name: "Limonadë", quantity: 1, unit_price: 2.5, subtotal: 2.5, special_instructions: "" },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/auth/me")) return json(me);
        if (url.includes("/waiter/staff")) return json([{ id: "w1", name: "Ana" }]);
        return json({ items: [order], total: 1, page: 1, page_size: 50, pages: 1 });
      }),
    );
    renderAt("orders", <OrdersPage />);

    expect(await screen.findByText("2× Qebapa, 1× Limonadë")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("Ana").length).toBeGreaterThan(0));
    expect(screen.getByText(/faqja 1 nga 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Porosia #1234, tavolina 7/ }));
    const drawer = await screen.findByRole("dialog", { name: "Porosia #1234" });
    expect(within(drawer).getByText("“pa qepë”")).toBeTruthy();
    expect(within(drawer).getByText("12 min")).toBeTruthy();
    expect(within(drawer).getByTestId("order-total").textContent).toBe(money(14.5));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
