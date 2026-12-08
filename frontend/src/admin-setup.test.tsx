/* Admin setup pages: tables & QR, settings (read-only look, hours, timers) and inviting staff. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import TablesPage from "./features/admin/TablesPage";
import SettingsPage from "./features/admin/SettingsPage";
import StaffPage from "./features/admin/StaffPage";
import { TenantProvider } from "./lib/tenantConfig";
import { tenantConfig } from "./test-tenant";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const ME = {
  id: "u1",
  email: "o@place.al",
  full_name: "Owner",
  role: "owner",
  restaurant: { id: "r1", slug: "place", name: "Place" },
  permissions: ["manage_tables", "edit_menu", "staff_manage", "orders_view", "reports"],
  is_device: false,
};

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

/** Answers by path; *routes* entries win over the defaults. */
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
      return json([]);
    }),
  );
}

function renderAt(sub: string, page: JSX.Element) {
  return render(
    <MemoryRouter initialEntries={[`/place/admin/${sub}`]}>
      <Routes>
        <Route path={`/:slug/admin/${sub}`} element={<TenantProvider slug="place">{page}</TenantProvider>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "t");
  setCurrentSlug("place");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:qr"), revokeObjectURL: vi.fn() }));
  // download() clicks a link to save the file; jsdom can't navigate
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setCurrentSlug(null);
  cleanup();
});

describe("Tavolinat & QR", () => {
  const tables = [
    { id: "a", number: 7, seats: 4, occupied: false, assigned_waiter_id: null, ordering_paused: false, zone_id: "z1" },
    { id: "b", number: 3, seats: 2, occupied: false, assigned_waiter_id: null, ordering_paused: false, zone_id: null },
  ];
  const routes = {
    "GET /tables/": () => json(tables),
    "GET /tables/zones": () => json([{ id: "z1", name: "Salla", sort_order: 0 }]),
    "GET /tables/tablets": () =>
      json([
        { number: 7, device_key: "k7", tablet_path: "/place/t/7?key=k7" },
        { number: 3, device_key: "k3", tablet_path: "/place/t/3?key=k3" },
      ]),
    "GET /tables/a/qr.svg": () => Promise.resolve(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } })),
    "GET /tables/b/qr.svg": () => Promise.resolve(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } })),
    "GET /tables/qr.pdf": () => Promise.resolve(new Response("%PDF", { headers: { "Content-Type": "application/pdf" } })),
    "POST /tables/zones": (c: Call) => json({ id: "z2", name: (c.body as { name: string }).name, sort_order: 1, branch_id: "br" }, 201),
  };

  it("lists the tables with their zones and guest links", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    expect(await screen.findByRole("button", { name: "Tavolina 7" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tavolina 3" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Salla · 1" })).toBeTruthy();
    expect(screen.getByText("/place/t/7")).toBeTruthy();
    // The first table is selected: its link and its QR preview
    await waitFor(() => expect((screen.getByLabelText("Lidhja e tavolinës") as HTMLInputElement).value).toBe(`${window.location.origin}/place/t/7?key=k7`));
    expect(await screen.findByAltText("Kodi QR i tavolinës 7")).toBeTruthy();
    expect(calls.some((c) => c.url.includes("/tables/a/qr.svg?base=" + encodeURIComponent(window.location.origin)))).toBe(true);
  });

  it("creates a zone", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    await screen.findByRole("button", { name: "Tavolina 7" });
    fireEvent.click(screen.getByRole("button", { name: "+ Zonë" }));
    fireEvent.change(screen.getByLabelText("Emri i zonës së re"), { target: { value: "Tarraca" } });
    fireEvent.click(screen.getByRole("button", { name: "Shto zonën" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url === "/api/tables/zones")?.body).toEqual({ name: "Tarraca", sort_order: 1 }));
  });

  it("downloads every QR card as one PDF for this address", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    await screen.findByRole("button", { name: "Tavolina 7" });
    fireEvent.click(screen.getByRole("button", { name: "Shkarko të gjitha QR (PDF)" }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/tables/qr.pdf"))).toBe(true));
    const url = new URL(calls.find((c) => c.url.startsWith("/api/tables/qr.pdf"))!.url, "http://x");
    expect(url.searchParams.get("base")).toBe(window.location.origin);
    expect(url.searchParams.get("layout")).toBe("a6");
    expect(url.searchParams.get("table_ids")).toBeNull();
  });

  it("downloads one table's card", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Tavolina 3" }));
    fireEvent.click(screen.getByLabelText(/6 në një fletë A4/));
    fireEvent.click(screen.getByRole("button", { name: "Shkarko kartën e T3" }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/tables/qr.pdf"))).toBe(true));
    const url = new URL(calls.find((c) => c.url.startsWith("/api/tables/qr.pdf"))!.url, "http://x");
    expect(url.searchParams.get("table_ids")).toBe("b");
    expect(url.searchParams.get("layout")).toBe("sheet");
  });

  it("shows an error with retry when the tables don't load", async () => {
    stubApi({ "GET /tables/": () => json({ detail: "boom" }, 500) });
    renderAt("tables", <TablesPage />);
    expect(await screen.findByText("Provo sërish")).toBeTruthy();
  });
});

describe("Cilësimet", () => {
  const config = tenantConfig({ slug: "place", name: "Place", logo_url: "/media/r1/brand/logo.png" });
  const settings = { kitchen_warn_min: 8, kitchen_late_min: 15, ticket_target_min: 15, stations: [], guest: { hours: { sq: "Çdo ditë", en: "Every day" } } };
  const routes = {
    "GET /tenant/config": () => json(config),
    "GET /restaurant/settings": () => json(settings),
    "PUT /restaurant/settings": () => json(settings),
  };

  it("shows the look read-only and saves hours and timers", async () => {
    stubApi(routes);
    renderAt("settings", <SettingsPage />);
    const brand = await screen.findByTestId("brand-readonly");
    await waitFor(() => expect(within(brand).getByText("Place")).toBeTruthy());
    expect(within(brand).getByRole("img").getAttribute("src")).toBe("/media/r1/brand/logo.png");
    expect(screen.getByText("Për ndryshime të pamjes, kontaktoni Tablio.")).toBeTruthy();
    // Nothing about the look can be edited
    expect(within(brand).queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/Publiko/)).toBeNull();

    const sq = (await screen.findByDisplayValue("Çdo ditë")) as HTMLTextAreaElement;
    fireEvent.change(sq, { target: { value: "Çdo ditë 08–00" } });
    const late = screen.getByLabelText(/Vonë/) as HTMLInputElement;
    fireEvent.change(late, { target: { value: "5" } });
    const save = screen.getByRole("button", { name: "Ruaj ndryshimet" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // late must be after warn
    fireEvent.change(late, { target: { value: "20" } });
    fireEvent.click(save);
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({
      kitchen_warn_min: 8,
      kitchen_late_min: 20,
      ticket_target_min: 15,
      hours: { sq: "Çdo ditë 08–00", en: "Every day" },
    });
  });
});

describe("Fto", () => {
  it("adds a person at once and shows the one-time password", async () => {
    stubApi({
      "GET /tenant/config": () => json(tenantConfig({ slug: "place" })),
      "POST /manager/staff": (c: Call) =>
        json({ id: "n1", ...(c.body as object), active: true, created_at: "2026-12-08T10:00:00Z", table_numbers: [], temporary_password: "abcd-EFGH-2345" }, 201),
    });
    renderAt("staff", <StaffPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Fto/ }));
    const dialog = screen.getByRole("dialog", { name: "Fto në ekip" });
    expect(within(dialog).queryByLabelText(/Fjalëkalimi/)).toBeNull(); // no password to invent
    fireEvent.change(within(dialog).getByLabelText("Emri"), { target: { value: "Arta" } });
    fireEvent.change(within(dialog).getByLabelText("Email"), { target: { value: " arta@place.al " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Kuzhinë" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Krijo llogarinë" }));
    expect((await screen.findByTestId("one-time-password")).textContent).toBe("abcd-EFGH-2345");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ full_name: "Arta", email: "arta@place.al", role: "kitchen" });
  });
});
