/* Waiter app: the notifications feed, zones, and ordering for a table without ever sending it twice. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import { byZone, isMine, notices, readyItems, unseenCount } from "./features/waiter/feed";
import OrderPicker from "./features/waiter/OrderPicker";
import { optionProblems, toggleOption, unitPrice } from "./features/tablet/pricing";
import type { FloorTable } from "./features/staff/types";
import type { MenuItem } from "./features/tablet/types";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const T = (over: Partial<FloorTable>): FloorTable => ({
  id: "t",
  number: 1,
  seats: 4,
  branch_id: "b",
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

const order = (id: string, status: "ready" | "preparing", picked: string | null = null) =>
  ({
    id,
    table_id: "t7",
    status,
    notes: "",
    created_at: "2026-12-05T19:00:00Z",
    updated_at: "2026-12-05T19:10:00Z",
    ready_at: "2026-12-05T19:10:00Z",
    picked_up_by: picked,
    items: [{ id: "i", menu_item_id: "m", name: "Qebapa", quantity: 2, unit_price: 6, subtotal: 12, special_instructions: "" }],
  }) as FloorTable["orders"][number];

const floor = [
  T({ id: "t7", number: 7, waiter_id: "ana", zone_name: "Tarraca", state: "ready", orders: [order("o1", "ready"), order("o2", "ready", "ben")] }),
  T({
    id: "t3",
    number: 3,
    waiter_id: "ben",
    state: "calling",
    requests: [
      { id: "r1", kind: "waiter", payment_method: "", created_at: "2026-12-05T19:05:00Z", acknowledged_by: null, acknowledged_name: "", acknowledged_at: null },
    ],
  }),
  T({
    id: "t9",
    number: 9,
    state: "bill",
    requests: [
      { id: "r2", kind: "bill", payment_method: "card", created_at: "2026-12-05T19:01:00Z", acknowledged_by: "ana", acknowledged_name: "Ana", acknowledged_at: "2026-12-05T19:02:00Z" },
    ],
  }),
];

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  setCurrentSlug(null);
  cleanup();
});

describe("notifications feed", () => {
  it("lists ready orders and guest requests, untaken first, with who took the rest", () => {
    const list = notices(floor, { ben: "Ben" });
    expect(list.map((n) => n.id)).toEqual(["r1", "o1", "r2", "o2"]);
    expect(list.find((n) => n.id === "o2")!.takenBy).toBe("Ben");
    expect(list.find((n) => n.id === "r2")!.detail).toBe("Me kartë");
  });

  it("counts only what is new on my tables (and tables nobody has)", () => {
    const list = notices(floor);
    expect(unseenCount(list, "ana")).toBe(1); // o1; r1 is Ben's table, r2 already taken
    expect(unseenCount(list, "ben")).toBe(1); // r1
    expect(isMine(floor[2], "ben")).toBe(true); // unassigned
  });

  it("groups tables by zone and counts items to bring out", () => {
    expect(byZone(floor).map((z) => [z.name, z.tables.map((t) => t.number)])).toEqual([
      ["Salla", [3, 9]],
      ["Tarraca", [7]],
    ]);
    expect(readyItems(floor[0])).toBe(4);
  });
});

const steak: MenuItem = {
  id: "m-steak",
  category_id: "c",
  name: "Biftek",
  name_en: "",
  description: "",
  description_en: "",
  price: 14,
  image_url: "",
  available: true,
  sort_order: 0,
  is_popular: false,
  is_signature: false,
  is_alcoholic: false,
  station: "grill",
  sizes: [],
  addons: [],
  option_groups: [
    { id: "side", name: "Garnitura", name_en: "", required: true, max: 1, options: [
      { id: "fries", name: "Patate", name_en: "", price: 0 },
      { id: "salad", name: "Sallatë", name_en: "", price: 1 },
    ] },
    { id: "sauce", name: "Salca", name_en: "", required: false, max: 2, options: [
      { id: "s1", name: "Tartar", name_en: "", price: 0.5 },
      { id: "s2", name: "Kosi", name_en: "", price: 0.5 },
      { id: "s3", name: "Djegëse", name_en: "", price: 0.5 },
    ] },
  ],
};

describe("option groups", () => {
  it("requires the required group, swaps pick-one, stops at the max", () => {
    expect(optionProblems(steak, [])).toEqual([{ group: "side", problem: "required" }]);
    let ids = toggleOption(steak, [], "side", "fries");
    ids = toggleOption(steak, ids, "side", "salad");
    expect(ids).toEqual(["salad"]);
    for (const s of ["s1", "s2", "s3"]) ids = toggleOption(steak, ids, "sauce", s);
    expect(ids).toEqual(["salad", "s1", "s2"]);
    expect(optionProblems(steak, ids)).toEqual([]);
    expect(unitPrice(steak, "", [], ids)).toBe(16);
  });
});

describe("ordering for a table", () => {
  it("retries with the same Idempotency-Key after a dropped connection", async () => {
    setCurrentSlug("place");
    localStorage.setItem("token", "t");
    const keys: string[] = [];
    let posts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/menu")) return json([{ id: "c", name: "Zgara", name_en: "", sort_order: 0, items: [{ ...steak, option_groups: [], id: "m-q", name: "Qebapa", price: 6 }] }]);
        keys.push((init?.headers as Record<string, string>)["Idempotency-Key"]);
        posts += 1;
        if (posts === 1) return Promise.reject(new TypeError("Failed to fetch"));
        return json({ id: "o-new", table_id: "t7", status: "pending", items: [] }, 201);
      }),
    );
    const sent = vi.fn();
    render(
      <MemoryRouter initialEntries={["/place/waiter"]}>
        <Routes>
          <Route path="/:slug/waiter" element={<OrderPicker tableId="t7" tableNumber={7} onClose={() => {}} onSent={sent} />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByText("Qebapa"));
    fireEvent.click(screen.getByRole("button", { name: /Dërgo në kuzhinë/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Dërgo në kuzhinë/ }));
    await waitFor(() => expect(sent).toHaveBeenCalled());
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });
});
