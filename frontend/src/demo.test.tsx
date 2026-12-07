/* Phase 8 – the sales demo: the bar (only in the demo restaurant), the role switcher, the tour,
 * "Bëje tëndin" (demo only) and the console's reset / create-from-demo. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoBar, { DemoStart } from "./features/demo/DemoBar";
import { STEPS, resetDemoCache, savedStep } from "./features/demo/tour";
import { allowedSections } from "./features/admin/AdminShell";
import { DemoPanel, type PlatformRestaurant } from "./features/platform/PlatformConsole";
import type { Me } from "./features/staff/kit";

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
      const path = url.replace(/^\/api/, "").split("?")[0];
      const handler = routes[`${c.method} ${path}`];
      return handler ? handler(c) : json({ detail: "not stubbed" }, 404);
    }),
  );
}

const INFO = {
  slug: "tablio-demo",
  name: "Tablio Demo Restaurant",
  roles: [
    { role: "owner", label: "Pronari", full_name: "Arben Krasniqi" },
    { role: "manager", label: "Menaxheri", full_name: "Vesa Gashi" },
    { role: "waiter", label: "Kamarieri", full_name: "Drin Berisha" },
    { role: "kitchen", label: "Kuzhina", full_name: "Besnik Shala" },
  ],
  guest_path: "/tablio-demo/t/7?key=K7",
  reset_at: null,
};

const demoRoutes = () => ({
  "GET /demo": () => json(INFO),
  "POST /demo/login": (c: Call) => json({ access_token: `tok-${(c.body as { role: string }).role}`, refresh_token: "r", role: "x" }),
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function renderAt(path: string, onSwitch = () => {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DemoBar onSwitch={onSwitch} />
      <Routes>
        <Route path="/demo" element={<DemoStart />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetDemoCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
  document.documentElement.classList.remove("demo-on");
});

describe("the demo bar", () => {
  it("is not shown in a real restaurant", async () => {
    stubApi(demoRoutes());
    renderAt("/peshku-i-pite/admin");
    await waitFor(() => expect(calls.some((c) => c.url === "/api/demo")).toBe(true));
    expect(screen.queryByText("DEMO")).toBeNull();
    expect(document.documentElement.classList.contains("demo-on")).toBe(false);
  });

  it("nor anywhere when there is no demo", async () => {
    stubApi({ "GET /demo": () => json({ detail: "The demo is not set up" }, 404) });
    renderAt("/tablio-demo/kitchen");
    await waitFor(() => expect(calls.length).toBe(1));
    expect(screen.queryByText("DEMO")).toBeNull();
  });

  it("/demo starts the tour on table 7's tablet", async () => {
    stubApi(demoRoutes());
    sessionStorage.setItem("tablio.demo.step", "12");
    renderAt("/demo");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tablio-demo/t/7?key=K7"));
    expect(await screen.findByText("DEMO")).toBeTruthy();
    expect(screen.getByText("Hapi 1/19")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Mysafiri" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: /Menyja/ })).toBeTruthy(); // the next step
    expect(document.documentElement.classList.contains("demo-on")).toBe(true);
  });

  it("a role tab signs in as that role and opens its screen", async () => {
    stubApi(demoRoutes());
    const onSwitch = vi.fn();
    renderAt("/tablio-demo/t/7", onSwitch);
    fireEvent.click(await screen.findByRole("tab", { name: "Kuzhina" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tablio-demo/kitchen"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ role: "kitchen" });
    expect(localStorage.getItem("token")).toBe("tok-kitchen");
    expect(onSwitch).toHaveBeenCalled();
    expect(screen.getByText(`Hapi ${STEPS.findIndex((s) => s.role === "kitchen") + 1}/19`)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Pronari" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tablio-demo/admin/menu"));
    expect(localStorage.getItem("token")).toBe("tok-owner");
  });

  it("next and back walk the tour, and the last step starts over", async () => {
    stubApi(demoRoutes());
    sessionStorage.setItem("tablio.demo.step", "17");
    renderAt("/tablio-demo/admin/reports");
    fireEvent.click(await screen.findByRole("button", { name: /Bëje tëndin/ }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tablio-demo/admin/make-it-yours"));
    expect(savedStep()).toBe(18);
    fireEvent.click(screen.getByRole("button", { name: "Hapi i mëparshëm" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tablio-demo/admin/reports"));
    fireEvent.click(screen.getByRole("button", { name: /Bëje tëndin/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Nga fillimi/ }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tablio-demo/t/7?key=K7"));
    // only one sign-in: the owner stayed the owner
    expect(calls.filter((c) => c.method === "POST").length).toBe(1);
  });
});

describe("Bëje tëndin", () => {
  const me = (is_demo: boolean): Me => ({
    id: "u",
    email: "owner@demo.tablio.app",
    full_name: "Arben",
    role: "owner",
    restaurant: { id: "r", slug: "x", name: "X", is_demo },
    permissions: ["branding", "edit_menu"],
    is_device: false,
  });
  it("is in the menu only in the demo", () => {
    expect(allowedSections(me(true)).map((s) => s.path)).toContain("make-it-yours");
    expect(allowedSections(me(false)).map((s) => s.path)).not.toContain("make-it-yours");
  });
});

describe("console", () => {
  const demoRow = { id: "d1", slug: "tablio-demo", name: "Tablio Demo Restaurant", is_demo: true, last_activity_at: null } as PlatformRestaurant;

  it("resets the demo now", async () => {
    stubApi({ "POST /platform/demo/reset": () => json({ reset_at: "2026-12-07T04:00:00Z", orders: 4210 }) });
    const onChange = vi.fn();
    render(
      <MemoryRouter>
        <DemoPanel demo={demoRow} onChange={onChange} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset demo now" }));
    expect(await screen.findByText(/4,210 orders of history/)).toBeTruthy();
    expect(onChange).toHaveBeenCalled();
  });

  it("creates a restaurant from the demo and shows the owner's invite link", async () => {
    stubApi({
      "POST /platform/restaurants/from-demo": (c) =>
        (c.body as { slug: string }).slug === "grill-dardania"
          ? json({ id: "n1", slug: "grill-dardania", dishes: 42, invite_url: "http://x/invite/abc", owner_emailed: false }, 201)
          : json({ detail: { code: "slug_taken", suggestion: "x-2" } }, 409),
    });
    render(
      <MemoryRouter>
        <DemoPanel demo={demoRow} onChange={() => {}} />
      </MemoryRouter>,
    );
    const create = screen.getByRole("button", { name: "Create from demo" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Restaurant name"), { target: { value: "Grill Dardania" } });
    expect((screen.getByLabelText("Address (slug)") as HTMLInputElement).value).toBe("grill-dardania");
    fireEvent.change(screen.getByLabelText("Owner email"), { target: { value: "blerta@dardania.al" } });
    fireEvent.click(create);
    expect(await screen.findByText(/created with 42 dishes/)).toBeTruthy();
    expect((screen.getByLabelText("Owner invite link") as HTMLInputElement).value).toBe("http://x/invite/abc");
    expect(calls[0].body).toEqual({ name: "Grill Dardania", slug: "grill-dardania", owner_name: "", owner_email: "blerta@dardania.al", default_language: "sq" });

    fireEvent.change(screen.getByLabelText("Restaurant name"), { target: { value: "X" } });
    fireEvent.change(screen.getByLabelText("Owner email"), { target: { value: "a@b.al" } });
    fireEvent.click(create);
    expect(await screen.findByText("That address is taken – try x-2.")).toBeTruthy();
  });
});
