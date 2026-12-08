/* Admin panel: who lands where, live board numbers, menu editor rules, guest option groups. */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { OldAdminRedirect } from "./App";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import { AdminIndex, allowedSections } from "./features/admin/AdminShell";
import { change } from "./features/admin/LivePage";
import { draftProblems, itemBody } from "./features/admin/MenuPage";
import DishSheet, { newDraft } from "./features/tablet/DishSheet";
import type { MenuItem } from "./features/tablet/types";
import type { Me } from "./features/staff/kit";

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const me = (role: Me["role"], permissions: string[]): Me => ({
  id: "u",
  email: "u@x.com",
  full_name: "Vesa Gashi",
  role,
  restaurant: { id: "r", slug: "place", name: "Place" },
  permissions,
  is_device: false,
});

const item = (over: Partial<MenuItem> = {}): MenuItem => ({
  id: "m",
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
  allergens: [],
  option_groups: [],
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  setCurrentSlug(null);
  cleanup();
});

describe("admin sections", () => {
  it("has settings but no branding page for anyone, and no billing", () => {
    const owner = allowedSections(me("owner", ["reports", "edit_menu", "manage_tables", "orders_view", "staff_manage", "branding", "billing"]));
    const manager = allowedSections(me("manager", ["reports", "edit_menu", "manage_tables", "orders_view", "staff_manage"]));
    expect(owner.map((s) => s.path)).not.toContain("branding");
    expect(owner.map((s) => s.path)).toContain("settings");
    expect(manager.map((s) => s.path)).toContain("settings");
    expect(manager.map((s) => s.path)).not.toContain("billing");
    // Owners and managers get the very same panel, starting on the month overview
    expect(manager.map((s) => s.path)).toEqual(owner.map((s) => s.path));
    expect(owner[0].path).toBe("overview");
  });

  it("sends the panel's old /admin addresses to /manager, keeping the section and query", async () => {
    for (const [from, to] of [
      ["/place/admin", "/place/manager"],
      ["/place/admin/reports?period=month", "/place/manager/reports?period=month"],
    ]) {
      render(
        <MemoryRouter initialEntries={[from]}>
          <Routes>
            <Route path="/:slug/admin/*" element={<OldAdminRedirect />} />
            <Route path="/:slug/manager/*" element={<Where />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByTestId("where").textContent).toBe(to);
      cleanup();
    }
  });

  it("opens the first section the role may see", async () => {
    setCurrentSlug("place");
    localStorage.setItem("token", "landing-token");
    vi.stubGlobal("fetch", vi.fn(() => json(me("manager", ["orders_view", "edit_menu"]))));
    render(
      <MemoryRouter initialEntries={["/place/manager"]}>
        <Routes>
          <Route path="/:slug/manager" element={<AdminIndex />} />
          <Route path="/:slug/manager/menu" element={<p>menu page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("menu page")).toBeTruthy();
  });
});

describe("live board", () => {
  it("compares with last week, and says nothing without last week", () => {
    expect(change(109, 100)).toEqual({ pct: 9, up: true });
    expect(change(80, 100)).toEqual({ pct: 20, up: false });
    expect(change(50, 0)).toBeNull();
  });
});

describe("menu editor", () => {
  it("refuses an item without a name, price or named options", () => {
    const d = { ...item({ name: "", price: 0 }), option_groups: [{ id: "g", name: "", name_en: "", required: true, max: 1, options: [] }] };
    expect(draftProblems(d)).toHaveLength(4);
    expect(draftProblems(item())).toEqual([]);
  });

  it("sends the first size's price and drops empty options", () => {
    const body = itemBody(
      item({
        sizes: [
          { code: "M", price: 8 },
          { code: "L", price: 10 },
        ],
        option_groups: [{ id: "g", name: "Salca", name_en: "", required: false, max: 0, options: [{ id: "a", name: "Kosi", name_en: "", price: 0.5 }, { id: "b", name: " ", name_en: "", price: 0 }] }],
      }),
    );
    expect(body.price).toBe(8);
    expect(body.option_groups[0].options.map((o) => o.id)).toEqual(["a"]);
    expect("id" in body).toBe(false);
  });
});

describe("guest option groups", () => {
  it("can't add a dish until the required option is picked, and prices the options", () => {
    const steak = item({
      option_groups: [
        { id: "side", name: "Garnitura", name_en: "Side", required: true, max: 1, options: [
          { id: "fries", name: "Patate", name_en: "Fries", price: 0 },
          { id: "salad", name: "Sallatë", name_en: "Salad", price: 1.5 },
        ] },
      ],
    });
    const confirm = vi.fn();
    render(<DishSheet initial={newDraft(steak)} onConfirm={confirm} onClose={() => {}} />);
    const add = screen.getAllByRole("button").find((b) => b.textContent?.includes("€14.00"))!;
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Sallatë/ }));
    const ready = screen.getAllByRole("button").find((b) => b.textContent?.includes("€15.50"))!;
    expect((ready as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(ready);
    expect(confirm.mock.calls[0][0].optionIds).toEqual(["salad"]);
  });
});
