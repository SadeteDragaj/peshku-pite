/* The hotel guest app: name check, ordering with a time and a payment, tracking, and the end of a
 * stay – and a restaurant's link, which must still open the table tablet. */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { STRINGS } from "./features/hotel/i18n";
import { useHotel } from "./features/hotel/store";
import { clock, deliverySlots, isServed, servedFirst, shortDate, stepOf, weekday, zonedMs } from "./features/hotel/time";
import type { HotelOrder } from "./features/hotel/types";
import { DEFAULT_SETTINGS } from "./lib/tenantConfig";
import { tenantConfig } from "./test-tenant";

const HOUR = 3_600_000;
const item = (over: object) => ({
  id: "flija", category_id: "c", name: "Flija", name_en: "Flija pie", description: "", description_en: "", price: 14, image_url: "",
  available: true, sort_order: 0, is_popular: false, is_signature: false, is_alcoholic: false, station: "kitchen", sizes: [], addons: [], ...over,
});
const MENU = [
  {
    id: "c", name: "Kryesore", name_en: "Mains", sort_order: 0,
    items: [
      item({}),
      item({ id: "wine", name: "Verë", name_en: "Wine", price: 8, is_alcoholic: true }),
      item({
        id: "beef", name: "Viç", name_en: "Beef", price: 26,
        option_groups: [{ id: "g", name: "Pjekja", name_en: "Doneness", required: true, max: 1, options: [{ id: "rare", name: "Pak", name_en: "Rare", price: 0 }] }],
      }),
    ],
  },
];

/** A tiny server: one room, one guest named Krasniqi. */
function server(venue: "hotel" | "restaurant" = "hotel") {
  const s = {
    token: "stay-1", // what the server accepts; "" = checked out
    orders: [] as HotelOrder[],
    posted: [] as { path: string; body: any; headers: Record<string, string> }[],
    orderError: null as null | [number, string],
    menu: MENU,
    calls: [] as string[],
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const stay = () => ({ room_number: 412, guest_last_name: "Krasniqi", checkout_at: new Date(Date.now() + 48 * HOUR).toISOString(), stay_token: s.token, delivery_lead_min: 30 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace(/^\/api/, "");
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    s.calls.push(`${init.method ?? "GET"} ${path}`);
    if (init.method === "POST") s.posted.push({ path, body, headers });
    if (path.startsWith("/tenant/config")) return json(tenantConfig({ slug: "grand", name: "Grand", settings: { ...DEFAULT_SETTINGS, venue } }));
    if (path.endsWith("/menu")) return json(s.menu);
    if (headers["X-Table-Key"] !== "k") return json({ detail: "Unknown table or wrong table key" }, 401);
    if (path.endsWith("/verify")) return body.last_name === "krasniqi" ? json(stay()) : json({ detail: body.last_name === "x" ? "verify_locked" : "stay_not_found" }, body.last_name === "x" ? 429 : 401);
    if (venue === "hotel" && (!s.token || headers["X-Stay-Token"] !== s.token)) return json({ detail: "stay_required" }, 401);
    if (path.endsWith("/stay")) return json(stay());
    if (path.endsWith("/orders")) {
      if (s.orderError) return json({ detail: s.orderError[1] }, s.orderError[0]);
      const now = new Date().toISOString();
      const order = {
        id: `o${s.orders.length + 1}`, table_id: "r", table_number: 412, session_id: "s", status: "pending", notes: body.notes, created_at: now, updated_at: now,
        deliver_at: body.deliver_at ?? null, payment_method: body.payment_method, start_at: body.deliver_at ? new Date(Date.parse(body.deliver_at) - HOUR / 2).toISOString() : now,
        items: [{ id: "i", menu_item_id: body.items[0].menu_item_id, name: "Flija", station: "kitchen", size: "", addons: [], quantity: 1, unit_price: 14, subtotal: 14, special_instructions: "" }],
      } as HotelOrder;
      s.orders.push(order);
      return json(order, 201);
    }
    if (path.endsWith("/tab")) {
      const sum = (os: HotelOrder[]) => os.reduce((n, o) => n + o.items[0].subtotal, 0);
      return json({ table_number: 412, session_id: "s", orders: s.orders, total: sum(s.orders), due: sum(s.orders.filter((o) => o.payment_method === "room")) });
    }
    if (path.endsWith("/requests")) return json([]);
    if (path.endsWith("/activity")) return new Response(null, { status: 204 });
    return json({ id: "r", number: 412, seats: 2, session_id: "s", ordering_paused: false });
  }));
  return s;
}

const open = (path = "/grand/t/412?key=k") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
const signIn = async (name = "krasniqi") => {
  fireEvent.change(await screen.findByLabelText("Last name"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
};
const add = async (dish: RegExp) => {
  fireEvent.click(await screen.findByRole("link", { name: dish }));
  fireEvent.click(await screen.findByRole("button", { name: /Add to order/ }));
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("WebSocket", class { readyState = 0; send() {} close() {} });
});
afterEach(() => {
  cleanup();
  useHotel.getState().signOut();
  vi.unstubAllGlobals();
});

describe("which app opens", () => {
  it("a restaurant's link still opens the table tablet and never asks for a name", async () => {
    const s = server("restaurant");
    open();
    await waitFor(() => expect(s.calls.some((c) => c.endsWith("/tables/412/tab"))).toBe(true));
    expect(screen.queryByLabelText("Last name")).toBeNull();
    expect(s.calls.some((c) => /stay|verify/.test(c))).toBe(false);
    expect(localStorage.getItem("tablio.tableKey.grand.412")).toBe("k");
  });
});

describe("signing in", () => {
  it("asks for the last name, explains a wrong one, and remembers the stay", async () => {
    const s = server();
    open();
    await signIn("Hoxha");
    expect((await screen.findByRole("alert")).textContent).toBe(STRINGS.en.errWrong);
    await signIn("x");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(STRINGS.en.errLocked));
    await signIn();
    expect(await screen.findByText(/Krasniqi · Room 412/)).toBeTruthy();

    cleanup();
    open("/grand/t/412"); // reload: no key in the address any more
    expect(await screen.findByText(/Krasniqi · Room 412/)).toBeTruthy();
    expect(s.posted.filter((p) => p.path.endsWith("/verify"))).toHaveLength(3);
  });

  it("sends a wrong name once, also in a browser where staff are signed in", async () => {
    localStorage.setItem("token", "a.b.c");
    localStorage.setItem("refresh_token", "r");
    const s = server();
    open();
    await signIn("Hoxha");
    await screen.findByRole("alert");
    expect(s.posted.filter((p) => p.path.endsWith("/verify"))).toHaveLength(1);
  });

  it("says so when the link opens no room", async () => {
    server();
    open("/grand/t/412?key=wrong");
    await signIn();
    expect(await screen.findByText(STRINGS.en.badKeyTitle)).toBeTruthy();
  });

  it("forgets everything when the stay ends, unsent orders included", async () => {
    const s = server();
    open("/grand/t/412/menu?key=k");
    await signIn();
    await add(/Flija pie/);
    localStorage.setItem("tablio.outbox.grand.412.stay-1", "[]");
    s.token = "";
    await act(() => useHotel.getState().refreshStay());
    expect(await screen.findByText(STRINGS.en.stayEnded)).toBeTruthy();
    expect(useHotel.getState().cart).toEqual([]);
    expect(localStorage.getItem("tablio.stay.grand.412")).toBeNull();
    expect(localStorage.getItem("tablio.outbox.grand.412.stay-1")).toBeNull();
  });
});

describe("ordering", () => {
  const toCart = async () => {
    open("/grand/t/412/menu?key=k");
    await signIn();
    await add(/Flija pie/);
    fireEvent.click(await screen.findByRole("link", { name: /View order/ }));
    await screen.findByRole("heading", { name: "Your order" });
  };

  it("orders now, charged to the room, and follows it", async () => {
    const s = server();
    await toCart();
    fireEvent.click(within(screen.getByRole("group", { name: "Guests & cutlery" })).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: /Place order/ }));
    expect(await screen.findByRole("heading", { name: "The kitchen has your order" })).toBeTruthy();
    const sent = s.posted.find((p) => p.path.endsWith("/orders"))!;
    expect(sent.body).toMatchObject({ payment_method: "room", notes: "Takëme për 2" });
    expect(sent.body.deliver_at).toBeUndefined();
    expect(sent.headers).toMatchObject({ "X-Table-Key": "k", "X-Stay-Token": "stay-1" });
    expect(sent.headers["Idempotency-Key"]).toMatch(/^r412-/);

    s.orders[0] = { ...s.orders[0], status: "ready", ready_at: new Date().toISOString(), picked_up_at: new Date().toISOString() };
    await act(() => useHotel.getState().refreshTab());
    expect(screen.getByRole("heading", { name: "Your order is on its way" })).toBeTruthy();
  });

  it("schedules for a chosen time and pays in cash; that isn't left for check-out", async () => {
    const s = server();
    await toCart();
    fireEvent.click(screen.getByRole("radio", { name: /Schedule for later/ }));
    expect((screen.getByRole("button", { name: /Choose a time/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Choose a time" })).getByRole("radio", { name: "07:30" }));
    fireEvent.click(screen.getByRole("radio", { name: /Cash on delivery/ }));
    fireEvent.click(screen.getByRole("button", { name: /Place order/ }));
    await screen.findByRole("heading", { name: "Your order is scheduled" });
    const { body } = s.posted.find((p) => p.path.endsWith("/orders"))!;
    expect(body.payment_method).toBe("door");
    expect(new Date(body.deliver_at).toLocaleTimeString("en-GB", { timeZone: "Europe/Tirane" })).toBe("07:30:00");

    fireEvent.click(screen.getByRole("link", { name: "My stay" }));
    const due = (await screen.findByText("To settle at check-out")).parentElement!;
    await waitFor(() => expect(due.textContent).toContain("€0.00"));
  });

  it("keeps the order and explains when the kitchen refuses it", async () => {
    const s = server();
    await toCart();
    s.orderError = [409, "ordering_paused"];
    fireEvent.click(screen.getByRole("button", { name: /Place order/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(STRINGS.en.paused);
    expect(useHotel.getState().cart).toHaveLength(1);
  });

  it("won't send a dish that sold out meanwhile", async () => {
    const s = server();
    await toCart();
    s.menu = [{ ...MENU[0], items: [item({ available: false })] }];
    await act(() => useHotel.getState().loadMenu());
    expect(screen.getByRole("alert").textContent).toContain("Flija pie");
    expect((screen.getByRole("button", { name: /Place order/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("needs the required choice, and asks for age once before alcohol", async () => {
    server();
    open("/grand/t/412/menu?key=k");
    await signIn();
    await add(/Beef/);
    expect(screen.getByRole("alert").textContent).toBe("Please choose: Doneness");
    fireEvent.click(screen.getByRole("radio", { name: /Rare/ }));
    fireEvent.click(screen.getByRole("button", { name: /Add to order/ }));
    await add(/Wine/);
    expect(useHotel.getState().cart).toHaveLength(1);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: /Yes/ }));
    expect(useHotel.getState().cart).toHaveLength(2);
    await add(/Wine/);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(useHotel.getState().cart[1].qty).toBe(2);
  });
});

describe("menu hours", () => {
  const TZ = "Europe/Tirane";
  const soon = (h: number) => clock(Date.now() + h * HOUR, TZ);
  /** Mains all day, and breakfast between two times. */
  const withBreakfast = (available_from: string, available_to: string, extra: object[] = []) =>
    [{ id: "b", name: "Mëngjesi", name_en: "Breakfast", sort_order: 0, available_from, available_to, items: [item({ id: "eggs", name: "Vezë", name_en: "Eggs" })] }, ...MENU, ...extra] as typeof MENU;
  const toCart = async (...dishes: RegExp[]) => {
    open("/grand/t/412/menu?key=k");
    await signIn();
    for (const d of dishes) await add(d);
    fireEvent.click(await screen.findByRole("link", { name: /View order/ }));
    await screen.findByRole("heading", { name: "Your order" });
  };

  it("lists what is served now first, and says when the rest is", async () => {
    const s = server();
    s.menu = withBreakfast(soon(3), soon(6));
    open("/grand/t/412/menu?key=k");
    await signIn();
    const headings = (await screen.findAllByRole("heading", { level: 2 })).map((h) => h.textContent);
    expect(headings).toEqual(["Mains", "Breakfast"]);
    expect(screen.getByText(STRINGS.en.notNow).parentElement!.textContent).toContain(`Served ${soon(3)}–${soon(6)}`);
  });

  it("only lets a dish that isn't served now be scheduled, at a time when it is", async () => {
    const s = server();
    s.menu = withBreakfast(soon(3), soon(6));
    await toCart(/Eggs/, /Flija pie/);
    expect((screen.getByRole("radio", { name: /As soon as possible/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Choose a time/ }) as HTMLButtonElement).disabled).toBe(true);
    const slots = within(screen.getByRole("radiogroup", { name: "Choose a time" })).getAllByRole("radio");
    const breakfast = { available_from: soon(3), available_to: soon(6) };
    for (const b of slots) expect(isServed(breakfast, zonedMs("2026-12-15", b.textContent!, TZ), TZ)).toBe(true);
    fireEvent.click(slots[0]);
    s.orderError = [400, "not_served_then"]; // the hours changed in the meantime
    fireEvent.click(screen.getByRole("button", { name: /Place order/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(STRINGS.en.errNotServed);
    expect(useHotel.getState().deliverAt).toBeNull();
    s.orderError = null;
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Choose a time" })).getAllByRole("radio")[0]);
    fireEvent.click(screen.getByRole("button", { name: /Place order/ }));
    await screen.findByRole("heading", { name: "Your order is scheduled" });
  });

  it("asks for separate orders when two dishes are never served together", async () => {
    const s = server();
    const late = { id: "n", name: "Natën", name_en: "Night menu", sort_order: 9, available_from: soon(8), available_to: soon(11), items: [item({ id: "soup", name: "Supë", name_en: "Soup" })] };
    s.menu = withBreakfast(soon(3), soon(6), [late]);
    await toCart(/Eggs/, /Soup/);
    expect(screen.getByRole("alert").textContent).toBe(STRINGS.en.orderApart);
    expect((screen.getByRole("button", { name: /Place order/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("follow the hotel's clock, past midnight too", () => {
    const night = { available_from: "23:00", available_to: "06:30" };
    const at = (t: string) => zonedMs("2026-12-15", t, TZ);
    expect(["22:59", "23:00", "02:00", "06:30"].map((t) => isServed(night, at(t), TZ))).toEqual([false, true, true, false]);
    expect(isServed({}, at("03:00"), TZ)).toBe(true);
    expect(servedFirst<{ id: number; available_from?: string; available_to?: string }>([{ id: 1, ...night }, { id: 2 }], at("12:00"), TZ).map((c) => c.id)).toEqual([2, 1]);
    expect(new Date(at("12:00")).toISOString()).toBe("2026-12-15T11:00:00.000Z");
    // Clocks go forward at 02:00 on 28 March 2027
    expect(new Date(zonedMs("2027-03-28", "12:00", TZ)).toISOString()).toBe("2027-03-28T10:00:00.000Z");
  });
});

describe("words and times", () => {
  it("has every text in every language", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v).map((x) => `${k}.${x}`) : [k]));
    expect(keys(STRINGS.sq).sort()).toEqual(keys(STRINGS.en).sort());
    expect(keys(STRINGS.de).sort()).toEqual(keys(STRINGS.en).sort());
  });

  it("offers half hours from the lead time to check-out, by the hotel's day", () => {
    const now = Date.parse("2026-12-14T21:10:00Z"); // 22:10 in Prishtina
    const days = deliverySlots(now, 30, Date.parse("2026-12-15T10:00:00Z"), "Europe/Belgrade");
    expect(days.map((d) => [d.day, d.slots.length])).toEqual([["2026-12-14", 2], ["2026-12-15", 23]]);
    expect(new Date(days[0].slots[0]).toISOString()).toBe("2026-12-14T22:00:00.000Z");
    expect(deliverySlots(now, 30, now + 20 * 60_000)).toEqual([]);
  });

  it("writes Albanian dates itself, and tells ready from on its way", () => {
    const ms = Date.parse("2026-12-17T10:00:00Z");
    expect([weekday(ms, "sq", "Europe/Belgrade"), shortDate(ms, "sq", "Europe/Belgrade")]).toEqual(["e enjte", "enj 17 dhj"]);
    expect(stepOf({ status: "ready" } as HotelOrder)).toBe(2);
    expect(stepOf({ status: "ready", picked_up_at: "x" } as HotelOrder)).toBe(3);
  });
});
