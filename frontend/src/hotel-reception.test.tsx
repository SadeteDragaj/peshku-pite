/* Hotel reception (check-in, extending, check-out) and menu hours in the manager's panel – and that
 * a restaurant's panel has neither. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowedSections } from "./features/admin/AdminShell";
import MenuPage from "./features/admin/MenuPage";
import RoomsPage, { type ReceptionRoom } from "./features/admin/RoomsPage";
import { clock, dayKey } from "./features/hotel/time";
import type { Me } from "./features/staff/kit";
import { DEFAULT_SETTINGS, TenantProvider } from "./lib/tenantConfig";
import { tenantConfig } from "./test-tenant";

const HOUR = 3_600_000;
const TZ = "Europe/Tirane";
const room = (number: number, over: Partial<ReceptionRoom> = {}): ReceptionRoom => ({
  id: `r${number}`, number, zone_id: "z", zone_name: `Kati ${Math.floor(number / 100)}`, guest_last_name: null, checkout_at: null, overdue: false, total: 0, ...over,
});
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

let rooms: ReceptionRoom[];
let category: Record<string, unknown>;
let refuse: null | [number, string];
let sent: { call: string; body: any }[];

function show(page: JSX.Element, venue: "hotel" | "restaurant" = "hotel") {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace(/^\/api/, "");
    if (init.method && init.method !== "GET") {
      sent.push({ call: `${init.method} ${path}`, body: JSON.parse(String(init.body)) });
      return refuse ? json({ detail: refuse[1] }, refuse[0]) : json({});
    }
    if (path.startsWith("/tenant/config")) return json(tenantConfig({ slug: "grand", settings: { ...DEFAULT_SETTINGS, venue } }));
    if (path === "/hotel/rooms") return json(rooms);
    if (path.endsWith("/menu")) return json([category]);
    if (path === "/auth/me") return json({ permissions: ["edit_menu", "stays"] });
    return json({ stations: [] });
  }));
  render(
    <MemoryRouter initialEntries={["/grand/manager/page"]}>
      <TenantProvider slug="grand">
        <Routes>
          <Route path="/:slug/manager/page" element={page} />
          <Route path="/:slug/manager" element={<p>Paneli i menaxherit</p>} />
        </Routes>
      </TenantProvider>
    </MemoryRouter>,
  );
}
const openRoom = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog");
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("WebSocket", class { readyState = 0; send() {} close() {} });
  sent = [];
  refuse = null;
  category = { id: "c", name: "Mëngjesi", name_en: "Breakfast", sort_order: 0, items: [] };
  rooms = [room(411), room(412, { guest_last_name: "Krasniqi", checkout_at: inHours(50), total: 41.5 }), room(501, { guest_last_name: "Müller", checkout_at: inHours(-2), overdue: true })];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("reception", () => {
  it("is in a hotel's menu only, for those who may check guests in", () => {
    const me = (permissions: string[]) => ({ permissions }) as Me;
    const paths = (m: Me, hotel?: boolean) => allowedSections(m, hotel).map((s) => s.path);
    expect(paths(me(["stays", "reports"]), true)).toContain("rooms");
    expect(paths(me(["reports"]), true)).not.toContain("rooms");
    expect(paths(me(["stays", "reports"]))).not.toContain("rooms");
  });

  it("sends a restaurant's manager back to the panel without asking for rooms", async () => {
    show(<RoomsPage />, "restaurant");
    expect(await screen.findByText("Paneli i menaxherit")).toBeTruthy();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/hotel/"))).toBe(false);
  });

  it("shows rooms by floor, and finds one by number or name", async () => {
    show(<RoomsPage />);
    const fourth = await screen.findByRole("region", { name: "Kati 4" });
    expect(within(fourth).getAllByRole("button")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /501.*Müller.*Vonë/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Kërko dhomën"), { target: { value: "muller" } });
    expect(screen.queryByRole("region", { name: "Kati 4" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Kërko dhomën"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Të lira/ }));
    expect(screen.queryByText("Krasniqi")).toBeNull();
    expect(screen.getByText("411")).toBeTruthy();
  });

  it("checks a guest in until tomorrow noon, hotel time", async () => {
    show(<RoomsPage />);
    const panel = await openRoom(/411/);
    const submit = within(panel).getByRole("button", { name: "Regjistro mysafirin" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(panel).queryByRole("region", { name: "Check-out" })).toBeNull();
    fireEvent.change(within(panel).getByLabelText(/Mbiemri/), { target: { value: " Hoxha " } });
    fireEvent.click(submit);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].call).toBe("POST /hotel/rooms/r411/check-in");
    expect(sent[0].body.last_name).toBe("Hoxha");
    const until = Date.parse(sent[0].body.checkout_at);
    expect([dayKey(until, TZ), clock(until, TZ)]).toEqual([dayKey(Date.now() + 24 * HOUR, TZ), "12:00"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("offers to close a bill left on an empty room", async () => {
    show(<RoomsPage />);
    refuse = [409, "room_has_open_bill"];
    const panel = await openRoom(/411/);
    fireEvent.change(within(panel).getByLabelText(/Mbiemri/), { target: { value: "Hoxha" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Regjistro mysafirin" }));
    refuse = null;
    fireEvent.click(await within(panel).findByRole("button", { name: "Mbyll llogarinë" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Po, mbylle" }));
    await waitFor(() => expect(sent[1]).toEqual({ call: "POST /waiter/tables/r411/close", body: { payment_method: "" } }));
    expect((within(panel).getByLabelText(/Mbiemri/) as HTMLInputElement).value).toBe("Hoxha");
  });

  it("corrects a name on an overdue stay without touching its time, and refuses a time that has passed", async () => {
    show(<RoomsPage />);
    const panel = await openRoom(/501/);
    const save = within(panel).getByRole("button", { name: "Ruaj ndryshimet" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Data e check-out"), { target: { value: "2020-01-01" } });
    expect(within(panel).getByText(/Kjo orë ka kaluar/)).toBeTruthy();
    expect(save.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Data e check-out"), { target: { value: dayKey(Date.parse(rooms[2].checkout_at!), TZ) } });
    fireEvent.change(within(panel).getByLabelText(/Mbiemri/), { target: { value: "Miller" } });
    fireEvent.click(save);
    await waitFor(() => expect(sent).toEqual([{ call: "PATCH /hotel/rooms/r501/stay", body: { last_name: "Miller" } }]));
  });

  it("checks out only after a payment is chosen and confirmed", async () => {
    show(<RoomsPage />);
    const panel = await openRoom(/412/);
    const out = within(panel).getByRole("button", { name: "Bëj check-out" }) as HTMLButtonElement;
    expect(out.disabled).toBe(true);
    fireEvent.click(within(panel).getByRole("radio", { name: "Me kartë" }));
    fireEvent.click(out);
    expect(sent).toEqual([]);
    fireEvent.click(within(panel).getByRole("button", { name: "Po, mbylle" }));
    await waitFor(() => expect(sent).toEqual([{ call: "POST /waiter/tables/r412/close", body: { payment_method: "card" } }]));
  });
});

describe("menu hours", () => {
  it("are set for a category, both times together, and cleared again", async () => {
    show(<MenuPage />);
    const hours = await screen.findByRole("group", { name: "Orari i shërbimit" });
    fireEvent.change(within(hours).getByLabelText("Nga ora"), { target: { value: "06:30" } });
    const save = within(hours).getByRole("button", { name: "Ruaj orarin" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(hours).getByLabelText("Deri në orën"), { target: { value: "11:00" } });
    category = { ...category, available_from: "06:30", available_to: "11:00" };
    fireEvent.click(save);
    fireEvent.click(await screen.findByRole("button", { name: "Gjithë ditën" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((s) => s.call)).toEqual(Array(2).fill("PATCH /menu/categories/c"));
    expect(sent.map((s) => s.body)).toEqual([{ available_from: "06:30", available_to: "11:00" }, { available_from: null, available_to: null }]);
  });

  it("aren't offered to a restaurant", async () => {
    show(<MenuPage />, "restaurant");
    await screen.findByRole("heading", { name: /Mëngjesi/ });
    expect(screen.queryByRole("group", { name: "Orari i shërbimit" })).toBeNull();
  });
});
