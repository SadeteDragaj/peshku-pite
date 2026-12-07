/* Phase 7 – super-admin console (English): list + metrics, restaurant actions, support access. */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterSupport, inSupport, leaveSupport } from "./lib/api";
import { PlatformHome, PlatformRestaurantPage, ago, type Metrics, type PlatformRestaurant } from "./features/platform/PlatformConsole";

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

const NOW = new Date().toISOString();
const row = (over: Partial<PlatformRestaurant>): PlatformRestaurant => ({
  id: "r1",
  name: "Peshku i Pitë",
  slug: "peshku-i-pite",
  status: "active",
  plan: "pro",
  is_demo: false,
  live: true,
  created_at: NOW,
  trial_ends_at: null,
  branches: 1,
  members: 6,
  orders: 900,
  orders_month: 120,
  last_activity_at: NOW,
  owner_email: "owner@peshku.al",
  mrr: 59,
  ...over,
});
const ROWS = [
  row({}),
  row({ id: "r2", name: "Furra e Lagjes", slug: "furra", status: "trial", plan: "starter", live: false, orders_month: 0, mrr: 0, owner_email: "arta@furra.al" }),
  row({ id: "r3", name: "Tablio Demo", slug: "tablio-demo", is_demo: true, mrr: 0, owner_email: "demo@tablio.app" }),
];
const METRICS: Metrics = {
  active_tenants: 2,
  paying_tenants: 1,
  trial_tenants: 1,
  suspended_tenants: 0,
  new_this_month: 1,
  total_orders: 900,
  orders_month: 120,
  mrr: 59,
  currency: "EUR",
  by_plan: { pro: 1, starter: 1 },
};
const DETAIL = {
  ...ROWS[1],
  timezone: "Europe/Tirane",
  currency: "EUR",
  default_language: "sq",
  live_at: null,
  plan_info: { key: "starter", name: "Starter", monthly_eur: 29, branches: 1, tables: 15 },
  owners: [{ id: "u2", full_name: "Arta", email: "arta@furra.al", last_seen_at: NOW }],
  support_sessions: [],
  audit: [{ id: "a1", action: "billing_signup", who: "arta@furra.al", created_at: NOW, data: {} }],
};
const PLANS = [
  { key: "starter", name: "Starter", monthly_eur: 29, branches: 1, tables: 15 },
  { key: "pro", name: "Pro", monthly_eur: 59, branches: 3, tables: 60 },
];

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "platform-token");
  localStorage.setItem("refresh_token", "platform-refresh");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<PlatformHome />} />
        <Route path="/admin/r/:id" element={<PlatformRestaurantPage />} />
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/:slug/admin" element={<p>restaurant admin</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("restaurant list", () => {
  it("shows the platform metrics and every restaurant, with search and filters", async () => {
    stubApi({ "GET /platform/restaurants": () => json(ROWS), "GET /platform/metrics": () => json(METRICS) });
    renderAt("/admin");
    expect(await screen.findByText("Furra e Lagjes")).toBeTruthy();
    const metrics = screen.getByLabelText("Platform metrics");
    expect(within(metrics).getByText("€59")).toBeTruthy();
    expect(within(metrics).getByText("1 new this month")).toBeTruthy();
    expect(screen.getByText("setting up")).toBeTruthy();
    expect(screen.getAllByText("just now").length).toBe(3);

    fireEvent.click(screen.getByRole("tab", { name: "trial" }));
    expect(screen.queryByText("Peshku i Pitë")).toBeNull();
    expect(screen.getByText("Furra e Lagjes")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "all" }));
    fireEvent.change(screen.getByLabelText("Search restaurants"), { target: { value: "peshku.al" } });
    expect(screen.getByText("Peshku i Pitë")).toBeTruthy();
    expect(screen.queryByText("Tablio Demo")).toBeNull();
  });

  it("sends anyone who isn't a platform admin to sign in", async () => {
    stubApi({ "GET /platform/restaurants": () => json({ detail: "Platform admins only" }, 403), "GET /platform/metrics": () => json({ detail: "x" }, 403) });
    renderAt("/admin");
    expect(await screen.findByText("login page")).toBeTruthy();
  });
});

describe("one restaurant", () => {
  it("changes the plan and marks it as paying", async () => {
    stubApi({
      "GET /platform/restaurants/r2": () => json(DETAIL),
      "GET /platform/plans": () => json(PLANS),
      "PUT /platform/restaurants/r2/plan": () => json({ ...DETAIL, plan: "pro", status: "active", mrr: 59 }),
    });
    renderAt("/admin/r/r2");
    fireEvent.change(await screen.findByLabelText("Plan"), { target: { value: "pro" } });
    fireEvent.change(screen.getByLabelText("Billing status"), { target: { value: "active" } });
    fireEvent.click(screen.getByRole("button", { name: "Save plan" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ plan: "pro", status: "active" }));
    expect(await screen.findByText("Plan saved.")).toBeTruthy();
  });

  it("needs a reason and a confirmation to suspend", async () => {
    stubApi({
      "GET /platform/restaurants/r2": () => json(DETAIL),
      "GET /platform/plans": () => json(PLANS),
      "POST /platform/restaurants/r2/suspend": () => json({ ...DETAIL, status: "suspended" }),
    });
    renderAt("/admin/r/r2");
    const suspend = (await screen.findByRole("button", { name: "Suspend restaurant" })) as HTMLButtonElement;
    expect(suspend.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason for suspending"), { target: { value: "Unpaid since October" } });
    expect(suspend.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(suspend);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/suspend"))?.body).toEqual({ reason: "Unpaid since October" }));
    expect(await screen.findByRole("button", { name: "Reactivate" })).toBeTruthy();
  });

  it("opens support access into the restaurant and keeps the platform sign-in to return to", async () => {
    stubApi({
      "GET /platform/restaurants/r2": () => json(DETAIL),
      "GET /platform/plans": () => json(PLANS),
      "POST /platform/restaurants/r2/support": () =>
        json({ access_token: "support-token", restaurant_slug: "furra", session: { id: "s1", active: true } }, 201),
    });
    renderAt("/admin/r/r2");
    const open = (await screen.findByRole("button", { name: "Open as support" })) as HTMLButtonElement;
    expect(open.disabled).toBe(true); // a reason is required
    fireEvent.change(screen.getByLabelText("Reason for support access"), { target: { value: "Owner asked for help with tables" } });
    fireEvent.change(screen.getByLabelText("Duration"), { target: { value: "30" } });
    fireEvent.click(open);
    expect(await screen.findByText("restaurant admin")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/support"))?.body).toEqual({ reason: "Owner asked for help with tables", minutes: 30 });
    expect(localStorage.getItem("token")).toBe("support-token");
    expect(localStorage.getItem("refresh_token")).toBeNull();
    expect(inSupport()).toBe(true);
    expect(leaveSupport()).toBe("/admin/r/r2");
    expect(localStorage.getItem("token")).toBe("platform-token");
    expect(localStorage.getItem("refresh_token")).toBe("platform-refresh");
  });
});

describe("helpers", () => {
  it("say how long ago", () => {
    const now = Date.parse("2026-12-06T12:00:00Z");
    expect(ago(null, now)).toBe("never");
    expect(ago("2026-12-06T11:30:00Z", now)).toBe("30 min ago");
    expect(ago("2026-12-06T07:00:00", now)).toBe("5 h ago"); // naive = UTC
    expect(ago("2026-12-03T12:00:00Z", now)).toBe("3 days ago");
  });

  it("support access can be entered and left once", () => {
    enterSupport("s", "/admin/r/x");
    expect(leaveSupport()).toBe("/admin/r/x");
    expect(leaveSupport()).toBe("/admin");
  });
});
