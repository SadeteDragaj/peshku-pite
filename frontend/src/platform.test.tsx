/* Tablio console (English): every restaurant and its on/off switch; adding a restaurant with its
 * first owner; one restaurant's look, logo, settings and features. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NewRestaurant, PlatformHome, RestaurantPage, changedFields, inkOn, slugify, type PlatformTenant, type TenantDetail } from "./features/platform/PlatformConsole";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

function stubApi(routes: Record<string, (c: Call) => Promise<Response>>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const raw = init?.body;
      const c: Call = { url, method: init?.method ?? "GET", body: typeof raw === "string" ? JSON.parse(raw) : raw };
      calls.push(c);
      const handler = routes[`${c.method} ${url.replace(/^\/api/, "").split("?")[0]}`];
      return handler ? handler(c) : json({ detail: "not stubbed" }, 404);
    }),
  );
}

const tenant = (over: Partial<PlatformTenant>): PlatformTenant => ({
  id: "t1",
  slug: "kafe-terra",
  name: "Kafe Terra",
  subdomain: null,
  is_active: true,
  created_at: new Date().toISOString(),
  staff: 4,
  orders: 1200,
  ...over,
});
const TENANTS = [tenant({}), tenant({ id: "t2", slug: "furra", name: "Furra e Lagjes", subdomain: "furra", staff: 2, orders: 0 })];

function renderAt() {
  render(
    <MemoryRouter initialEntries={["/admin"]}>
      <Routes>
        <Route path="/admin" element={<PlatformHome />} />
        <Route path="/login" element={<p>sign in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.setItem("token", "platform-token");
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("tenant list", () => {
  it("lists every tenant with its address, staff and orders, and searches", async () => {
    stubApi({ "GET /platform/tenants": () => json(TENANTS) });
    renderAt();
    expect(await screen.findByText("Kafe Terra")).toBeTruthy();
    expect(screen.getByText("2 active of 2", { exact: false })).toBeTruthy();
    expect(screen.getByText("/furra")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search tenants"), { target: { value: "furra" } });
    expect(screen.queryByText("Kafe Terra")).toBeNull();
    expect(screen.getByText("Furra e Lagjes")).toBeTruthy();
  });

  it("switches a tenant off after confirming, and on again", async () => {
    let active = true;
    stubApi({
      "GET /platform/tenants": () => json(TENANTS),
      "PUT /platform/tenants/t1/active": (c) => {
        active = (c.body as { is_active: boolean }).is_active;
        return json(tenant({ is_active: active }));
      },
    });
    renderAt();
    const toggle = await screen.findByRole("switch", { name: "Kafe Terra active" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ is_active: false });
    expect(screen.getByText("1 active of 2", { exact: false })).toBeTruthy();
    fireEvent.click(toggle); // switching on needs no confirmation
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  it("keeps the tenant on when the confirmation is cancelled", async () => {
    stubApi({ "GET /platform/tenants": () => json(TENANTS) });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderAt();
    fireEvent.click(await screen.findByRole("switch", { name: "Kafe Terra active" }));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("has no plans, billing, demo or support access", async () => {
    stubApi({ "GET /platform/tenants": () => json(TENANTS) });
    renderAt();
    const table = await screen.findByRole("table");
    for (const word of [/plan/i, /mrr/i, /trial/i, /support/i, /demo/i, /suspend/i]) {
      expect(within(table).queryByText(word)).toBeNull();
    }
  });

  it("sends anyone who isn't a platform admin to sign in", async () => {
    stubApi({ "GET /platform/tenants": () => json({ detail: "Platform admins only" }, 403) });
    renderAt();
    expect(await screen.findByText("sign in page")).toBeTruthy();
  });
});


function renderRoute(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<p>restaurant list</p>} />
        <Route path="/admin/new" element={<NewRestaurant />} />
        <Route path="/admin/t/:id" element={<RestaurantPage />} />
        <Route path="/login" element={<p>sign in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const OPTIONS = { fonts: { fraunces: "Fraunces", lora: "Lora" }, features: ["call_waiter", "inventory"], languages: ["sq", "en"] };
const detail = (over: Partial<TenantDetail> = {}): TenantDetail => ({
  ...tenant({ id: "s1", slug: "salt", name: "Salt", staff: 1, orders: 0 }),
  logo_url: "",
  cover_image_url: "",
  primary_color: "#16181A",
  secondary_color: "#6B665D",
  accent_color: "#1F5C3F",
  font_family: "fraunces",
  default_language: "sq",
  currency: "EUR",
  time_zone: "Europe/Tirane",
  features: { call_waiter: true, inventory: false },
  owners: [{ email: "owner@salt.al", full_name: "Drita" }],
  menu_items: 0,
  tables: 10,
  ...over,
});

describe("adding a restaurant", () => {
  it("previews dark text on a light accent and white on a dark one", () => {
    expect(inkOn("#C8F135")).toBe("#16181A");
    expect(inkOn("#1F5C3F")).toBe("#FFFFFF");
  });

  it("turns a name into its address", () => {
    expect(slugify("Salt Prishtinë")).toBe("salt-prishtine");
    expect(slugify("  Çajtore e Vjetër!! ")).toBe("cajtore-e-vjeter");
  });

  it("adds the restaurant and its owner and shows the one-time password once", async () => {
    stubApi({
      "GET /platform/options": () => json(OPTIONS),
      "POST /platform/tenants": () => json({ tenant: detail(), owner_email: "owner@salt.al", temporary_password: "abcd-EFGH-2345" }, 201),
    });
    renderRoute("/admin/new");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Salt Prishtinë" } });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe("salt-prishtine");
    fireEvent.change(screen.getByLabelText("Owner's email"), { target: { value: "owner@salt.al" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Accent colour" }), { target: { value: "#1F5C3F" } });
    fireEvent.click(screen.getByRole("button", { name: "Add restaurant" }));
    expect((await screen.findByTestId("tenant-password")).textContent).toBe("abcd-EFGH-2345");
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ name: "Salt Prishtinë", slug: "salt-prishtine", owner_email: "owner@salt.al", accent_color: "#1F5C3F" });
    expect(screen.getByRole("link", { name: /Add logo & cover/ }).getAttribute("href")).toBe("/admin/t/s1");
  });

  it("shows why the server refused it", async () => {
    stubApi({
      "GET /platform/options": () => json(OPTIONS),
      "POST /platform/tenants": () => json({ detail: "slug: a tenant with slug 'salt' already exists" }, 422),
    });
    renderRoute("/admin/new");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Salt" } });
    fireEvent.change(screen.getByLabelText("Owner's email"), { target: { value: "o@salt.al" } });
    fireEvent.click(screen.getByRole("button", { name: "Add restaurant" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
  });
});

describe("one restaurant", () => {
  it("sends only what changed", () => {
    const saved = detail();
    expect(changedFields(saved, { ...saved, name: "Salt Prishtina", features: { ...saved.features, inventory: true } })).toEqual({
      name: "Salt Prishtina",
      features: { call_waiter: true, inventory: true },
    });
    expect(changedFields(saved, { ...saved })).toEqual({});
  });

  it("changes the look and features, previews them, and uploads the logo", async () => {
    stubApi({
      "GET /platform/options": () => json(OPTIONS),
      "GET /platform/tenants/s1": () => json(detail()),
      "PATCH /platform/tenants/s1": (c) => json(detail(c.body as Partial<TenantDetail>)),
      "POST /platform/tenants/s1/images/logo": () => json(detail({ logo_url: "/media/s1/logo/a.webp" })),
    });
    renderRoute("/admin/t/s1");
    expect(await screen.findByRole("heading", { name: "Salt" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "No changes" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Salt Prishtina" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "lora" } });
    fireEvent.click(screen.getByRole("switch", { name: "Inventory (stock)" }));
    expect(within(screen.getByTestId("look-preview")).getByText("Salt Prishtina")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Saved ✓" })).toBeTruthy());
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ name: "Salt Prishtina", font_family: "lora", features: { call_waiter: true, inventory: true } });

    const file = new File(["png"], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload logo"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByAltText("Logo").getAttribute("src")).toBe("/media/s1/logo/a.webp"));
    expect(calls.find((c) => c.url.includes("/images/logo"))!.body).toBeInstanceOf(FormData);
  });
});
