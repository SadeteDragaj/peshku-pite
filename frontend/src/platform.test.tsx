/* Super-admin console (English): every tenant, and switching one on or off. Nothing else. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlatformHome, type PlatformTenant } from "./features/platform/PlatformConsole";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

function stubApi(routes: Record<string, (c: Call) => Promise<Response>>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const c: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : undefined };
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
