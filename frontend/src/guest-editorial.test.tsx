/* Guest app in the "Modern Editorial" design: the category's featured dish leads with the
 * category name set large, dishes without a photo get a drawn plate (never stripes), the order
 * opens as a side panel, and adding a dish makes the order pill bump. */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MenuScreen, { featuredOf } from "./features/tablet/MenuScreen";
import { useTablet } from "./features/tablet/store";
import type { Category, MenuItem } from "./features/tablet/types";
import { tenantConfig } from "./test-tenant";

const item = (over: Partial<MenuItem>): MenuItem =>
  ({
    id: "m-1",
    category_id: "c-1",
    name: "Levrek",
    name_en: "Sea bass",
    description: "",
    description_en: "",
    price: 12,
    image_url: "",
    available: true,
    sort_order: 0,
    is_popular: false,
    is_signature: false,
    is_alcoholic: false,
    station: "kitchen",
    sizes: [],
    addons: [],
    allergens: [],
    ...over,
  }) as MenuItem;

const cat = (items: MenuItem[]): Category => ({ id: "c-1", name: "Peshku", name_en: "Fish", sort_order: 0, items });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  useTablet.setState({
    slug: "te-ura",
    tableNumber: 7,
    key: "k",
    lang: "sq",
    restaurant: tenantConfig(),
    menu: null,
    cart: [],
    orderNote: "",
    outbox: [],
    rejected: false,
    requests: [],
    tab: { orders: [], total: 0 } as never,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("featured dish", () => {
  it("is an orderable dish with a photo: signature first, then popular, then the first one", () => {
    const plain = item({ id: "a", image_url: "/a.jpg" });
    const popular = item({ id: "b", image_url: "/b.jpg", is_popular: true });
    const signature = item({ id: "c", image_url: "/c.jpg", is_signature: true });
    expect(featuredOf(cat([plain, popular, signature]))?.id).toBe("c");
    expect(featuredOf(cat([plain, popular]))?.id).toBe("b");
    expect(featuredOf(cat([plain]))?.id).toBe("a");
    // Never one without a photo, sold out or without a price
    const soldOut = item({ id: "d", image_url: "/d.jpg", is_signature: true, available: false });
    const noPrice = item({ id: "e", image_url: "/e.jpg", is_signature: true, price: 0 });
    const noPhoto = item({ id: "f", is_signature: true });
    expect(featuredOf(cat([soldOut, noPrice, noPhoto]))).toBeUndefined();
  });

  it("leads the category with its name set large; the other dishes follow as cards", () => {
    useTablet.setState({
      menu: [cat([item({ id: "a", name: "Kallamar" }), item({ id: "b", name: "Levrek", image_url: "/l.jpg", is_signature: true })])],
    });
    render(
      <MemoryRouter>
        <MenuScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Peshku" })).toBeTruthy();
    const cards = screen.getAllByTestId("dish-card");
    expect(cards.map((c) => within(c).getAllByRole("button")[0].getAttribute("aria-label"))).toEqual(["Levrek", "Kallamar"]);
    expect(screen.getByText("01 / 01")).toBeTruthy();
  });

  it("a dish without a photo gets a drawn plate", () => {
    useTablet.setState({ menu: [cat([item({ id: "a" })])] });
    render(
      <MemoryRouter>
        <MenuScreen />
      </MemoryRouter>,
    );
    const card = screen.getByTestId("dish-card");
    expect(within(card).getByTestId("plated-placeholder")).toBeTruthy();
    expect(card.querySelector("img")).toBeNull();
  });
});

describe("the order", () => {
  it("adding a dish fills the order pill and bumps it; the pill opens the order panel", () => {
    vi.useFakeTimers();
    useTablet.setState({ menu: [cat([item({ id: "a", name: "Kallamar", price: 8 })])] });
    render(
      <MemoryRouter>
        <MenuScreen />
      </MemoryRouter>,
    );
    const pill = () => screen.getByRole("button", { name: "Porosia juaj" });
    expect(pill().textContent).toContain("Porosia");
    fireEvent.click(screen.getByRole("button", { name: "Shto në porosi: Kallamar" }));
    expect(useTablet.getState().cart).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(700));
    expect(pill().textContent).toContain("€8.00");
    expect(pill().className).toContain("animate-bump");

    fireEvent.click(pill());
    const panel = screen.getByRole("dialog", { name: "Porosia juaj" });
    expect(within(panel).getByText("Kallamar")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /Shiko porosinë/ }).getAttribute("href")).toBe("/te-ura/t/7/review");
    fireEvent.click(within(panel).getByRole("button", { name: "Mbyll" }));
    expect(screen.queryByRole("dialog", { name: "Porosia juaj" })).toBeNull();
  });
});
