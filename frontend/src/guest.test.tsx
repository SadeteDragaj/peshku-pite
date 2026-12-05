/* Phase 4 guest app: branding on the welcome screen, allergens and sold-out on the menu,
 * the "currently unavailable" state, order notes, a refused order with retry, the tracker and theme contrast. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AttractScreen from "./features/tablet/AttractScreen";
import MenuScreen from "./features/tablet/MenuScreen";
import ReviewScreen from "./features/tablet/ReviewScreen";
import { trackerSteps } from "./features/tablet/StatusScreen";
import TabletLayout from "./features/tablet/TabletLayout";
import { useTablet } from "./features/tablet/store";
import { contrast, textOn, themeVars } from "./features/tablet/theme";
import type { CartLine, Category, GuestRestaurant, MenuItem } from "./features/tablet/types";

const restaurant: GuestRestaurant = {
  name: "Te Ura",
  slug: "te-ura",
  status: "active",
  default_language: "sq",
  currency: "EUR",
  branding: { intro: { sq: "Peshk i freskët çdo ditë.", en: "Fresh fish every day." }, accent: "#1F3A8A" },
} as GuestRestaurant;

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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => json({}));
  vi.stubGlobal("fetch", fetchMock);
  useTablet.setState({
    slug: "te-ura",
    tableNumber: 7,
    key: "k",
    lang: "sq",
    restaurant,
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
});

describe("welcome screen", () => {
  it("shows the restaurant's name, intro, the table and Powered by tablio", () => {
    render(
      <MemoryRouter>
        <AttractScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Te Ura");
    expect(screen.getByText("Peshk i freskët çdo ditë.")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
    expect(document.body.textContent).toContain("Powered by tablio");
    // No logo yet → initials tile, not another restaurant's logo
    expect(document.querySelector("img")).toBeNull();
  });

  it("switches the intro to English", () => {
    useTablet.setState({ lang: "en" });
    render(
      <MemoryRouter>
        <AttractScreen />
      </MemoryRouter>,
    );
    expect(screen.getByText("Fresh fish every day.")).toBeTruthy();
  });
});

describe("menu", () => {
  const menu: Category[] = [
    {
      id: "c-1",
      name: "Peshk",
      name_en: "Fish",
      sort_order: 0,
      items: [
        item({ id: "a", name: "Levrek", allergens: ["fish", "gluten_free"] }),
        item({ id: "b", name: "Koce", available: false }),
        item({ id: "c", name: "Sallatë", allergens: [] }),
      ],
    },
  ];

  it("shows allergen tags, a sold-out card, and nothing for allergens not recorded", () => {
    useTablet.setState({ menu });
    render(
      <MemoryRouter>
        <MenuScreen />
      </MemoryRouter>,
    );
    const cards = screen.getAllByTestId("dish-card");
    expect(cards).toHaveLength(3);
    const [levrek, koce, sallate] = cards;
    expect(levrek.textContent).toContain("Peshk");
    expect(levrek.textContent).toContain("Pa gluten");
    expect(koce.dataset.soldOut).toBe("true");
    expect(koce.textContent).toContain("Mbaroi për sot");
    expect(sallate.querySelector("[aria-label='Alergjenë']")).toBeNull();
  });

  it("shows a skeleton while loading and a message when the menu is empty", () => {
    const { rerender } = render(
      <MemoryRouter>
        <MenuScreen />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("menu-skeleton")).toBeTruthy();
    useTablet.setState({ menu: [] });
    rerender(
      <MemoryRouter>
        <MenuScreen />
      </MemoryRouter>,
    );
    expect(document.body.textContent).toContain("Menyja po përgatitet");
  });
});

describe("restaurant unavailable", () => {
  it("a suspended restaurant shows 'currently unavailable' instead of the menu", async () => {
    fetchMock.mockImplementation(async () => json({ detail: "restaurant_unavailable" }, 403));
    useTablet.setState({ restaurant: null, table: null });
    render(
      <MemoryRouter initialEntries={["/te-ura/t/7?key=k"]}>
        <Routes>
          <Route path="/:slug/t/:number" element={<TabletLayout />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(useTablet.getState().phase).toBe("unavailable"));
    expect(await screen.findByText("Momentalisht jo në dispozicion")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Provo sërish" })).toBeTruthy();
  });
});

describe("sending an order", () => {
  const line: CartLine = { uid: "l1", item: item({}), qty: 1, size: "", addonIds: [], chips: [], note: "" };
  const orderPosts = () => fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/orders") && init?.method === "POST");

  it("sends the note for the whole order and clears it afterwards", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).endsWith("/orders") && init?.method === "POST" ? json({ id: "o-1", items: [] }, 201) : json({ orders: [], total: 0 }),
    );
    useTablet.setState({ cart: [line] });
    useTablet.getState().setOrderNote("sillni pijet menjëherë");
    await useTablet.getState().sendOrder();
    const body = JSON.parse(orderPosts()[0][1].body as string);
    expect(body.notes).toBe("sillni pijet menjëherë");
    expect(useTablet.getState().orderNote).toBe("");
  });

  it("a refused order shows why, keeps the basket, and can be sent again", async () => {
    let refuse = true;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/orders") && init?.method === "POST")
        return refuse ? json({ detail: "ordering_paused" }, 409) : json({ id: "o-1", items: [] }, 201);
      return json({ orders: [], total: 0 });
    });
    useTablet.setState({ cart: [line] });
    render(
      <MemoryRouter initialEntries={["/te-ura/t/7/review"]}>
        <Routes>
          <Route path="/:slug/t/:number/review" element={<ReviewScreen />} />
          <Route path="/:slug/t/:number/status" element={<p>status page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Dërgo porosinë në kuzhinë/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Porosia nuk u dërgua");
    expect(alert.textContent).toContain("ndalur");
    expect(useTablet.getState().cart).toHaveLength(1);

    refuse = false;
    fireEvent.click(screen.getByRole("button", { name: /Provo sërish/ }));
    expect(await screen.findByText("status page")).toBeTruthy();
    expect(orderPosts()).toHaveLength(2);
  });
});

describe("order tracker", () => {
  const state = (s: Parameters<typeof trackerSteps>[0]) =>
    trackerSteps(s).map((x) => (x.done ? "done" : x.active ? "active" : "todo"));
  it("received → preparing → ready", () => {
    expect(state("pending")).toEqual(["done", "todo", "todo"]);
    expect(state("preparing")).toEqual(["done", "active", "todo"]);
    expect(state("ready")).toEqual(["done", "done", "active"]);
    expect(state("served")).toEqual(["done", "done", "done"]);
  });
});

describe("theme", () => {
  it("puts readable text on the accent: ink on lime, white on dark blue", () => {
    expect(textOn("#C8F135")).toBe("#16181A");
    expect(textOn("#1F3A8A")).toBe("#FFFFFF");
    for (const accent of ["#C8F135", "#E9963F", "#1F3A8A", "#FFFFFF", "#000000"]) {
      expect(contrast(accent, textOn(accent))).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("falls back to lime for a missing or broken accent", () => {
    expect(themeVars({})).toMatchObject({ "--g-accent": "#C8F135" });
    expect(themeVars({ accent: "orange" })).toMatchObject({ "--g-accent": "#C8F135" });
    expect(themeVars({ accent: "#e9963f" })).toMatchObject({ "--g-accent": "#e9963f" });
  });
});
