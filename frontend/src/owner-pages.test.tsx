/* S5 owner pages: the month overview, the menu manager's cards with drag-and-drop, the zone plan
 * and QR card previews, and the staff people cards. */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import { TenantProvider } from "./lib/tenantConfig";
import { tenantConfig } from "./test-tenant";
import MenuPage from "./features/admin/MenuPage";
import OverviewPage, { bestDays, weekdayTotals } from "./features/admin/OverviewPage";
import TablesPage from "./features/admin/TablesPage";
import StaffPage from "./features/admin/StaffPage";
import { reorder } from "./features/staff/drawer";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const ME = {
  id: "u1",
  email: "o@place.al",
  full_name: "Owner",
  role: "owner",
  restaurant: { id: "r1", slug: "place", name: "Place" },
  permissions: ["manage_tables", "edit_menu", "staff_manage", "orders_view", "reports", "toggle_sold_out"],
  is_device: false,
};

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

function stubApi(routes: Record<string, (c: Call) => Promise<Response>>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const c: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : undefined };
      calls.push(c);
      const path = url.replace(/^\/api/, "").split("?")[0];
      const key = `${c.method} ${path}`;
      if (routes[key]) return routes[key](c);
      if (path === "/auth/me") return json(ME);
      if (c.method !== "GET") return Promise.resolve(new Response(null, { status: 204 }));
      return json([]);
    }),
  );
}

function renderAt(sub: string, page: JSX.Element) {
  return render(
    <MemoryRouter initialEntries={[`/place/manager/${sub}`]}>
      <Routes>
        <Route path={`/:slug/manager/${sub}`} element={<TenantProvider slug="place">{page}</TenantProvider>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** A dataTransfer jsdom doesn't have: what dragStart stores, drop reads. */
function dataTransfer() {
  const store: Record<string, string> = {};
  return { setData: (k: string, v: string) => (store[k] = v), getData: (k: string) => store[k] ?? "", effectAllowed: "" };
}

const sent = (method: string, path: string) => calls.filter((c) => c.method === method && c.url.split("?")[0] === `/api${path}`);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "t");
  setCurrentSlug("place");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:qr"), revokeObjectURL: vi.fn() }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setCurrentSlug(null);
  cleanup();
});

describe("drag-and-drop order", () => {
  it("moves one entry and leaves the rest in order", () => {
    expect(reorder(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorder(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(reorder(["a", "b"], 0, 5)).toEqual(["a", "b"]);
  });
});

describe("Përmbledhje", () => {
  const report = {
    period: "month",
    start: "2026-12-01",
    end: "2026-12-31",
    totals: { revenue: 1200, orders: 80, avg_order: 15, kitchen_min: 11 },
    previous: { revenue: 1000, orders: 70, avg_order: 14.3, kitchen_min: 12 },
    series: [
      { label: "2026-12-05", revenue: 300, orders: 20 },
      { label: "2026-12-06", revenue: 500, orders: 31 },
      { label: "2026-12-07", revenue: 0, orders: 0 },
      { label: "2026-12-08", revenue: 400, orders: 29 },
    ],
    best_sellers: [{ menu_item_id: "m1", name: "Tavë me karkaleca", quantity: 30, revenue: 480, image_url: "/media/r1/item/t.webp" }],
    worst_sellers: [],
    heatmap: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (d === 5 && h === 20 ? 9 : d === 0 && h === 13 ? 2 : 0))),
    heatmap_from: "2026-12-01",
    stations: [],
    by_waiter: [],
  };

  it("adds up weekdays and picks the best dates", () => {
    expect(weekdayTotals(report.heatmap)).toEqual([2, 0, 0, 0, 0, 9, 0]);
    expect(bestDays(report.series as never).map((p) => p.label)).toEqual(["2026-12-06", "2026-12-08", "2026-12-05"]);
  });

  it("shows the month's revenue, best sellers and busiest days", async () => {
    stubApi({ "GET /manager/reports": () => json(report) });
    renderAt("overview", <OverviewPage />);
    expect(await screen.findByText("Tavë me karkaleca", {}, { timeout: 4000 })).toBeTruthy();
    expect(calls.some((c) => /\/manager\/reports\?period=month&day=\d{4}-\d{2}-\d{2}/.test(c.url))).toBe(true);
    expect(screen.getByRole("region", { name: "Të ardhurat" })).toBeTruthy();
    expect(screen.getByRole("meter", { name: "e shtunë: 9 porosi" })).toBeTruthy();
    const best = screen.getByTestId("best-days");
    expect(within(best).getAllByRole("listitem")[0].textContent).toContain("6 dhjetor");
  });
});

describe("Menyja", () => {
  const item = (id: string, name: string, category_id: string, sort_order: number, price = 5) => ({
    id,
    category_id,
    name,
    name_en: "",
    description: "",
    description_en: "",
    price,
    image_url: "",
    available: true,
    sort_order,
    is_popular: false,
    is_signature: false,
    is_alcoholic: false,
    station: "kitchen",
    sizes: [],
    addons: [],
    allergens: [],
    option_groups: [],
  });
  const menu = [
    { id: "c1", name: "Zgara", name_en: "", sort_order: 0, items: [item("a", "Qebapa", "c1", 0), item("b", "Bërxollë", "c1", 1), item("c", "Pleskavicë", "c1", 2)] },
    { id: "c2", name: "Pije", name_en: "", sort_order: 1, items: [item("d", "Limonadë", "c2", 0, 2.5)] },
  ];
  const routes = {
    "GET /guest/place/menu": () => json(menu),
    "GET /restaurant/settings": () => json({ kitchen_warn_min: 8, kitchen_late_min: 15, ticket_target_min: 15, stations: [{ code: "kitchen", name: "Kuzhina" }], guest: {} }),
  };

  it("shows dishes as photo cards and saves a dragged order in one request", async () => {
    // The save stays pending: the new order must show before the server answers
    stubApi({ ...routes, "PUT /menu/order": () => new Promise<Response>(() => {}) });
    renderAt("menu", <MenuPage />);
    const grid = await screen.findByTestId("dish-grid", {}, { timeout: 4000 });
    expect(within(grid).getByRole("listitem", { name: "Qebapa" })).toBeTruthy();
    const dt = dataTransfer();
    fireEvent.dragStart(within(grid).getByRole("listitem", { name: "Qebapa" }), { dataTransfer: dt });
    fireEvent.dragOver(within(grid).getByRole("listitem", { name: "Pleskavicë" }), { dataTransfer: dt });
    fireEvent.drop(within(grid).getByRole("listitem", { name: "Pleskavicë" }), { dataTransfer: dt });
    await waitFor(() => expect(sent("PUT", "/menu/order")[0]?.body).toEqual({ items: ["b", "c", "a"] }));
    // Shown in the new order straight away
    expect(within(grid).getAllByRole("listitem").map((li) => li.getAttribute("aria-label")).slice(0, 3)).toEqual(["Bërxollë", "Pleskavicë", "Qebapa"]);
  });

  it("reorders categories from the keyboard, edits a price in place and opens the side panel", async () => {
    stubApi(routes);
    renderAt("menu", <MenuPage />);
    await screen.findByTestId("dish-grid", {}, { timeout: 4000 });
    const grip = screen.getByRole("button", { name: /Zhvendos Pije/ });
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    await waitFor(() => expect(sent("PUT", "/menu/order")[0]?.body).toEqual({ categories: ["c2", "c1"] }));
    // Still on "Zgara": moving categories doesn't switch the dishes shown
    expect(screen.getByRole("heading", { name: /^Zgara/ })).toBeTruthy();

    const price = screen.getByLabelText("Çmimi: Bërxollë");
    fireEvent.change(price, { target: { value: "7,50" } });
    fireEvent.blur(price);
    await waitFor(() => expect(sent("PATCH", "/menu/items/b")[0]?.body).toEqual({ price: 7.5 }));

    fireEvent.click(screen.getByRole("button", { name: "Ndrysho Qebapa" }));
    const panel = await screen.findByRole("dialog", { name: "Redaktori i pjatës" });
    expect((within(panel).getByLabelText("Emri") as HTMLInputElement).value).toBe("Qebapa");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Tavolinat: plani i zonave dhe kartat QR", () => {
  const tables = [
    { id: "a", number: 7, seats: 4, occupied: false, assigned_waiter_id: null, ordering_paused: false, zone_id: "z1" },
    { id: "b", number: 3, seats: 2, occupied: false, assigned_waiter_id: null, ordering_paused: false, zone_id: "z2" },
  ];
  const svg = () => Promise.resolve(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }));
  const routes = {
    "GET /tenant/config": () => json(tenantConfig({ slug: "place", name: "Place", logo_url: "/media/r1/brand/logo.png" })),
    "GET /tables/": () => json(tables),
    "GET /tables/zones": () =>
      json([
        { id: "z1", name: "Salla", sort_order: 0 },
        { id: "z2", name: "Tarraca", sort_order: 1 },
      ]),
    "GET /tables/a/qr.svg": svg,
    "GET /tables/b/qr.svg": svg,
  };
  // The server's list follows each PATCH
  const live = () => {
    const rows = tables.map((t): Omit<typeof t, "zone_id"> & { zone_id: string | null } => ({ ...t }));
    const patch = (id: string) => (c: Call) => {
      const row = rows.find((t) => t.id === id)!;
      row.zone_id = (c.body as { zone_id: string }).zone_id || null;
      return json(row);
    };
    return { ...routes, "GET /tables/": () => json(rows), "PATCH /tables/a": patch("a"), "PATCH /tables/b": patch("b") };
  };

  it("moves a table to another zone by dragging, or from its menu", async () => {
    stubApi(live());
    renderAt("tables", <TablesPage />);
    await screen.findByRole("button", { name: "Tavolina 7" }, { timeout: 4000 });
    fireEvent.click(screen.getByRole("radio", { name: "Plani i zonave" }));
    const plan = screen.getByTestId("zone-plan");
    const terrace = within(plan).getByRole("region", { name: "Zona Tarraca" });
    const dt = dataTransfer();
    fireEvent.dragStart(within(plan).getByRole("listitem", { name: "Tavolina 7" }), { dataTransfer: dt });
    fireEvent.dragOver(terrace, { dataTransfer: dt });
    fireEvent.drop(terrace, { dataTransfer: dt });
    await waitFor(() => expect(sent("PATCH", "/tables/a")[0]?.body).toEqual({ zone_id: "z2" }));
    await waitFor(() => expect(within(terrace).getByRole("listitem", { name: "Tavolina 7" })).toBeTruthy());

    fireEvent.change(within(plan).getByLabelText("Zona e T3"), { target: { value: "" } });
    await waitFor(() => expect(sent("PATCH", "/tables/b")[0]?.body).toEqual({ zone_id: "" }));
  });

  it("previews every printed card with the logo, number and zone", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    await screen.findByRole("button", { name: "Tavolina 7" }, { timeout: 4000 });
    fireEvent.click(screen.getByRole("radio", { name: "Kartat QR" }));
    const cards = screen.getByTestId("qr-cards");
    const t7 = within(cards).getByRole("listitem", { name: "Karta e T7" });
    expect(within(t7).getByText("Salla")).toBeTruthy();
    await waitFor(() => expect(within(t7).getByAltText("QR i T7")).toBeTruthy());
    await waitFor(() => expect(t7.querySelector('img[src="/media/r1/brand/logo.png"]')).toBeTruthy());
    expect(screen.getByRole("button", { name: "Printo të gjitha QR" })).toBeTruthy();
  });
});

describe("Stafi", () => {
  const staff = [
    { id: "u1", email: "o@place.al", full_name: "Vesa Gashi", role: "owner", active: true, created_at: "2026-01-01T00:00:00Z", table_numbers: [] },
    { id: "w1", email: "ana@place.al", full_name: "Ana Berisha", role: "waiter", active: true, created_at: "2026-01-01T00:00:00Z", table_numbers: [3, 7] },
    { id: "k1", email: "k@place.al", full_name: "Kuzhina", role: "kitchen", active: true, created_at: "2026-01-01T00:00:00Z", table_numbers: [] },
  ];

  it("shows people cards with role chips, presence and a role filter", async () => {
    stubApi({
      "GET /manager/staff": () => json(staff),
      "GET /manager/live": () => json({ staff: [{ id: "w1", online: true, last_seen_at: null }] }),
    });
    renderAt("staff", <StaffPage />);
    const people = await screen.findByTestId("people", {}, { timeout: 4000 });
    await waitFor(() => expect(within(people).getAllByRole("listitem")).toHaveLength(3));
    const ana = within(people).getByRole("listitem", { name: "Ana Berisha" });
    expect(within(ana).getByText("Kamarier")).toBeTruthy();
    expect(within(ana).getByText("Tavolinat 3, 7")).toBeTruthy();
    await waitFor(() => expect(within(ana).getByText("aktiv tani")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Kuzhinë/ })));
    expect(within(people).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual(["Kuzhina"]);
  });
});
