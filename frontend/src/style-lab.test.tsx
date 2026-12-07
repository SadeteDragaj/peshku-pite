/* Style lab (redesign preview): the real menu in three directions, a preview cart that never
 * orders, the tenant's branding on request, and a side-by-side compare view. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaticTenant } from "./lib/tenantConfig";
import StyleLab from "./features/style-lab/StyleLab";
import { tokensFor } from "./features/style-lab/shared";
import { tenantConfig } from "./test-tenant";
import type { Category, MenuItem } from "./features/tablet/types";

const item = (over: Partial<MenuItem>): MenuItem => ({
  id: "i",
  category_id: "c1",
  name: "Pjatë",
  name_en: "Dish",
  description: "Përshkrim",
  description_en: "Description",
  price: 5,
  image_url: "/media/x/a.jpg",
  available: true,
  sort_order: 0,
  is_popular: false,
  is_signature: false,
  is_alcoholic: false,
  station: "kitchen",
  sizes: [],
  addons: [],
  ...over,
});

const MENU: Category[] = [
  {
    id: "c1",
    name: "Peshku",
    name_en: "Fish",
    sort_order: 0,
    items: [
      item({ id: "f1", name: "Levrek", name_en: "Sea bass", price: 12, is_signature: true }),
      item({ id: "f2", name: "Kallamar", name_en: "Squid", price: 8 }),
      item({ id: "f3", name: "Merluc", name_en: "Hake", price: 7, image_url: "" }),
      item({ id: "f4", name: "Karkaleca", name_en: "Shrimp", price: 0 }),
    ],
  },
  { id: "c2", name: "Pije", name_en: "Drinks", sort_order: 1, items: [item({ id: "d1", category_id: "c2", name: "Limonadë", name_en: "Lemonade", price: 3 })] },
  { id: "c3", name: "Bosh", name_en: "Empty", sort_order: 2, items: [] },
];

const PESHKU = tenantConfig({
  slug: "peshku-i-pite",
  name: "Peshku i Pitë",
  logo_url: "/media/p/logo.png",
  primary_color: "#183A3D",
  accent_color: "#E9963F",
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    if (url.includes("/menu")) return Promise.resolve(new Response(JSON.stringify(MENU), { status: 200, headers: { "Content-Type": "application/json" } }));
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (query: string) =>
  render(
    <StaticTenant config={PESHKU}>
      <MemoryRouter initialEntries={[`/peshku-i-pite/style-lab${query}`]}>
        <Routes>
          <Route path="/:slug/style-lab" element={<StyleLab />} />
        </Routes>
      </MemoryRouter>
    </StaticTenant>,
  );

describe("style lab", () => {
  it.each(["a", "b", "c"])("direction %s shows the real menu from the tenant's guest API", async (d) => {
    open(`?d=${d}`);
    expect(await screen.findAllByText("Levrek")).not.toHaveLength(0);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/guest/peshku-i-pite/menu");
    expect(screen.getAllByText("Kallamar").length).toBeGreaterThan(0);
    // An unpriced dish can't be added; empty categories are left out
    expect(screen.getAllByText("Së shpejti").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Shto Karkaleca/ })).toBeNull();
    expect(screen.queryByText("Bosh")).toBeNull();
    // Switching category shows its dishes
    fireEvent.click(screen.getByRole("button", { name: "Pije" }));
    expect(await screen.findAllByText("Limonadë")).not.toHaveLength(0);
    expect(screen.queryByText("Kallamar")).toBeNull();
  });

  it.each(["a", "b", "c"])("direction %s: adding a dish fills the preview cart, nothing is ordered", async (d) => {
    open(`?d=${d}`);
    fireEvent.click(await screen.findByRole("button", { name: "Shto Kallamar" }));
    fireEvent.click(screen.getByRole("button", { name: "Shto Kallamar" }));
    await waitFor(() => expect(screen.getAllByText("€16.00").length).toBeGreaterThan(0));
    // Only the menu was fetched – no order was sent
    expect(fetchMock.mock.calls.every(([u]) => String(u).endsWith("/menu"))).toBe(true);
  });

  it("the item sheet picks a size and quantity", async () => {
    MENU[0].items[1] = item({ id: "f2", name: "Kallamar", sizes: [{ code: "S", price: 8 }, { code: "L", price: 11 }] });
    open("?d=a");
    fireEvent.click(await screen.findByRole("button", { name: "Shto Kallamar" }));
    const sheet = await screen.findByRole("dialog", { name: "Kallamar" });
    fireEvent.click(within(sheet).getByRole("button", { name: /L · €11\.00/ }));
    fireEvent.click(within(sheet).getByRole("button", { name: "+" }));
    fireEvent.click(within(sheet).getByRole("button", { name: /Shto në porosi/ }));
    await waitFor(() => expect(screen.getAllByText("€22.00").length).toBeGreaterThan(0));
    MENU[0].items[1] = item({ id: "f2", name: "Kallamar", name_en: "Squid", price: 8 });
  });

  it("speaks English when asked", async () => {
    open("?d=c");
    await screen.findAllByText("Levrek");
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect((await screen.findAllByText("Sea bass")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Drinks" })).toBeTruthy();
  });

  it("branding off shows the direction's own palette; on, the tenant's logo and colours", async () => {
    const plain = tokensFor("a", PESHKU, false);
    expect(plain.text).toBe("#2B211C");
    expect(plain.logo).toBe("");
    const branded = tokensFor("a", PESHKU, true);
    expect(branded.text).toBe("#183A3D");
    expect(branded.accent).toBe("#E9963F");
    expect(branded.display).toBe(PESHKU.font_stack);
    expect(tokensFor("b", PESHKU, true).bg).toBe("#0F0F0F"); // night stays night

    const { container } = open("?d=b&brand=1");
    await screen.findAllByText("Levrek");
    expect(container.querySelector('img[src="/media/p/logo.png"]')).not.toBeNull();
  });

  it("compare shows the three directions side by side", () => {
    open("?compare=1&brand=1");
    const frames = document.querySelectorAll("iframe");
    expect([...frames].map((f) => f.getAttribute("src"))).toEqual([
      "/peshku-i-pite/style-lab?d=a&bare=1&brand=1",
      "/peshku-i-pite/style-lab?d=b&bare=1&brand=1",
      "/peshku-i-pite/style-lab?d=c&bare=1&brand=1",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
