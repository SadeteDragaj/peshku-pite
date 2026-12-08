/* Manager (S4): live KPI strip with a sparkline, "Kërkon vëmendje" with one-click actions, kitchen
 * bars by station, and reports with a chosen date range, an area chart and dishes with photos. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LivePage, { StationBars, needsAttention } from "./features/admin/LivePage";
import ReportsPage from "./features/admin/ReportsPage";
import type { FloorTable, LiveBoard, Report } from "./features/staff/types";
import { setCurrentSlug } from "./lib/tenant";

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();

const ME = {
  id: "u",
  email: "m@x.al",
  full_name: "Vesa Gashi",
  role: "manager",
  restaurant: { id: "r", slug: "place", name: "Place" },
  permissions: ["reports", "orders_view", "toggle_sold_out", "pause_ordering", "reassign_tables", "floor", "order_prep"],
  is_device: false,
};

const BOARD: LiveBoard = {
  now: new Date().toISOString(),
  today: { revenue: 240, orders: 18, avg_order: 13.3, kitchen_min: 11 },
  last_week: { revenue: 200, orders: 15, avg_order: 13.3, kitchen_min: 12 },
  ticket_target_min: 15,
  tables_total: 12,
  tables_busy: 5,
  tables_waiting_food: 2,
  open_calls: 1,
  active_orders: 4,
  longest_waiting: [
    { order_id: "o-late", table_number: 4, status: "preparing", minutes: 22, summary: "2× Qebapa" },
    { order_id: "o-new", table_number: 6, status: "pending", minutes: 17, summary: "1× Supë" },
    { order_id: "o-ok", table_number: 8, status: "preparing", minutes: 5, summary: "1× Sallatë" },
  ],
  stations: [
    { code: "kitchen", name: "Kuzhina", queue: 3, avg_min: 18 },
    { code: "bar", name: "Bari", queue: 0, avg_min: 4 },
  ],
  hourly: ["17", "18", "19", "20"].map((label, i) => ({ label, revenue: 40 + i * 20, orders: 3, compare: 30 + i * 15, weekend: false })),
  latest_closure: null,
  staff: [
    { id: "w1", name: "Ana Berisha", initials: "AB", role: "waiter", online: true, last_seen_at: ago(1), table_numbers: [4, 6] },
    { id: "k1", name: "Driton Morina", initials: "DM", role: "kitchen", online: false, last_seen_at: ago(90), table_numbers: [] },
  ],
};

const table = (over: Partial<FloorTable>): FloorTable => ({
  id: "t",
  number: 1,
  seats: 4,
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

const FLOOR = [
  table({ id: "t3", number: 3, state: "calling", since: ago(6), waiter_name: "Ana Berisha", requests: [{ id: "r1", kind: "waiter", payment_method: "", created_at: ago(6), acknowledged_by: null, acknowledged_name: "", acknowledged_at: null }] }),
  table({ id: "t5", number: 5, state: "bill", since: ago(2), requests: [{ id: "r2", kind: "bill", payment_method: "card", created_at: ago(2), acknowledged_by: "w1", acknowledged_name: "Ana", acknowledged_at: ago(1) }] }),
  table({ id: "t4", number: 4, state: "waiting", since: ago(22), zone_name: "Terasa" }),
];

const MENU = [{ id: "c", name: "Zgara", name_en: "", sort_order: 0, items: [{ id: "m-x", name: "Levrek", available: false }, { id: "m-y", name: "Qebapa", available: true }] }];

let calls: { method: string; url: string; body: unknown }[] = [];
function stub(extra: (url: string) => Promise<Response> | null = () => null) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = url.replace(/^\/api/, "");
      calls.push({ method, url: path, body: init?.body ? JSON.parse(init.body as string) : undefined });
      const e = extra(path);
      if (e) return e;
      if (method !== "GET") return json({});
      if (path.startsWith("/auth/me")) return json(ME);
      if (path.startsWith("/manager/live")) return json(BOARD);
      if (path.startsWith("/waiter/floor")) return json(FLOOR);
      if (path.includes("/menu")) return json(MENU);
      return json({});
    }),
  );
}

class FakeSocket {
  readyState = 0;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  send() {}
  close() {}
}

function renderAt(path: string, el: ReactElement) {
  return render(
    <MemoryRouter initialEntries={[`/place/manager/${path}`]}>
      <Routes>
        <Route path={`/:slug/manager/${path}`} element={el} />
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
  cleanup();
  vi.unstubAllGlobals();
  setCurrentSlug(null);
});

describe("needs attention", () => {
  it("unanswered calls first, then tickets past the red time, then sold-out dishes – each with its action", () => {
    const list = needsAttention(BOARD, FLOOR, MENU[0].items, 15);
    expect(list.map((a) => [a.kind, a.title, a.action])).toEqual([
      ["call", "T3 thërret kamarierin", "E mora"], // the bill at T5 was already taken
      ["late", "T4 pret 22 min", "Gati"],
      ["late", "T6 pret 17 min", "Fillo"],
      ["soldout", "Levrek", "Rikthe"],
    ]);
    expect(list[1].next).toBe("ready");
    expect(list[2].next).toBe("preparing");
  });
});

describe("live dashboard", () => {
  it("four KPIs with a sparkline; attention items act in one click", async () => {
    stub();
    renderAt("live", <LivePage />);
    const strip = await screen.findByTestId("kpi-strip");
    for (const name of ["Tavolina të hapura", "Porosi aktive", "Koha mesatare e biletës", "Të ardhurat sot"]) expect(within(strip).getByRole("region", { name })).toBeTruthy();
    expect(within(strip).getByTestId("sparkline")).toBeTruthy();
    expect(within(strip).getByText(/▲ 20%/)).toBeTruthy();

    const attention = await screen.findByTestId("attention");
    await waitFor(() => expect(within(attention).getByText("Levrek")).toBeTruthy());
    fireEvent.click(within(attention).getByText("T3 thërret kamarierin").closest("li")!.querySelector("button")!);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/waiter/requests/r1/ack")).toBe(true));
    fireEvent.click(within(within(attention).getByText("T4 pret 22 min").closest("li")!).getByRole("button", { name: "Gati" }));
    await waitFor(() => expect(calls).toContainEqual({ method: "PATCH", url: "/orders/o-late/status", body: { status: "ready" } }));
    fireEvent.click(within(within(attention).getByText("Levrek").closest("li")!).getByRole("button", { name: "Rikthe" }));
    await waitFor(() => expect(calls).toContainEqual({ method: "PUT", url: "/menu/items/m-x/availability", body: { available: true } }));

    expect(screen.getByRole("region", { name: "Veprime të shpejta" })).toBeTruthy();
    expect(screen.getAllByRole("img", { name: /^T4: vonohet/ }).length).toBe(1); // mini-map marks it late
    expect(screen.getByText("aktiv tani")).toBeTruthy();
  });

  it("station bars turn amber or terracotta past the target and red time", () => {
    render(<StationBars stations={BOARD.stations} target={15} late={20} />);
    const kitchen = screen.getByRole("meter", { name: "Kuzhina: 18 min" });
    expect(kitchen.firstElementChild!.className).toContain("bg-status-preparing");
    expect(screen.getByRole("meter", { name: "Bari: 4 min" }).firstElementChild!.className).toContain("bg-status-ready");
  });
});

describe("reports", () => {
  const report = (over: Partial<Report> = {}): Report => ({
    period: "week",
    start: "2026-11-30",
    end: "2026-12-06",
    totals: { revenue: 120, orders: 10, avg_order: 12, kitchen_min: 9 },
    previous: { revenue: 100, orders: 10, avg_order: 10, kitchen_min: 10 },
    series: [
      { label: "2026-11-30", revenue: 20, orders: 2, compare: 10, weekend: false },
      { label: "2026-12-01", revenue: 100, orders: 8, compare: 50, weekend: false },
    ],
    best_sellers: [
      { menu_item_id: "m1", name: "Qebapa", quantity: 12, revenue: 72, image_url: "/media/r/item/q.webp" },
      { menu_item_id: "m2", name: "Supë", quantity: 4, revenue: 16, image_url: "" },
    ],
    worst_sellers: [],
    heatmap: Array.from({ length: 7 }, () => Array(24).fill(0)),
    heatmap_from: "2026-11-30",
    stations: [],
    by_waiter: [],
    ...over,
  });

  it("chosen dates ask for period=range; dishes show their photos; the chart is an area", async () => {
    stub((url) => (url.startsWith("/manager/reports?period=range") ? json(report({ period: "range", start: "2026-11-01", end: "2026-11-20" })) : url.startsWith("/manager/reports") ? json(report()) : null));
    renderAt("reports", <ReportsPage />);
    expect(await screen.findByTestId("revenue-area")).toBeTruthy();
    const dishes = screen.getByTestId("top-dishes");
    expect(dishes.querySelector("img")!.getAttribute("src")).toBe("/media/r/item/q.webp");
    expect(within(dishes).getByText("S")).toBeTruthy(); // no photo: the initial

    fireEvent.click(screen.getByRole("button", { name: "Datat" }));
    fireEvent.change(screen.getByLabelText("Nga data"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("Deri më"), { target: { value: "2026-11-20" } });
    await waitFor(() => expect(calls.some((c) => c.url === "/manager/reports?period=range&start=2026-11-01&end=2026-11-20")).toBe(true));
    expect(await screen.findByText("1 – 20 nëntor 2026")).toBeTruthy();
    // Dates the wrong way round: nothing is asked
    const before = calls.length;
    fireEvent.change(screen.getByLabelText("Nga data"), { target: { value: "2026-11-25" } });
    expect(screen.getByText("Zgjidhni datat: e para para të dytës")).toBeTruthy();
    expect(calls.slice(before).some((c) => c.url.includes("start=2026-11-25"))).toBe(false);
  });
});
