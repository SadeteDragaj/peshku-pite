/* Staff shell (S2): light / dark that never leaks into the guest app, the slim sidebar, the top
 * bar's live dot and notifications, and which live events become notifications. */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLayout } from "./features/admin/AdminShell";
import { sqDay } from "./features/staff/kit";
import { describeEvent, useStaffFeed } from "./features/staff/live";
import { setCurrentSlug } from "./lib/tenant";
import { nextPref, useThemePref } from "./lib/staffTheme";

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));

const ME = {
  id: "u",
  email: "vesa@place.al",
  full_name: "Vesa Gashi",
  role: "owner",
  restaurant: { id: "r", slug: "place", name: "Place" },
  permissions: ["reports", "edit_menu", "manage_tables", "orders_view", "staff_manage"],
  is_device: false,
};

class FakeSocket {
  readyState = 0;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  send() {}
  close() {}
}

function renderShell() {
  return render(
    <MemoryRouter initialEntries={["/place/manager/live"]}>
      <Routes>
        <Route path="/:slug/manager" element={<AdminLayout />}>
          <Route path="live" element={<p>live page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "t");
  setCurrentSlug("place");
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", vi.fn(() => json(ME)));
  useStaffFeed.getState().clear();
  useThemePref.getState().set("light");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setCurrentSlug(null);
  document.documentElement.classList.remove("staff-dark");
});

describe("live events → notifications", () => {
  it("tells about new orders, guests calling and bills; ignores the rest", () => {
    expect(describeEvent({ event: "order_created", order_id: "o1", table_number: 7 })).toMatchObject({ kind: "order", title: "Porosi e re · Tavolina 7" });
    expect(describeEvent({ event: "service_request", request: { id: "r1", kind: "bill", table_number: 4 } })).toMatchObject({ kind: "bill", title: "Tavolina 4 kërkon llogarinë" });
    expect(describeEvent({ event: "service_request", request: { id: "r2", kind: "waiter", table_number: 2 } })?.title).toBe("Tavolina 2 thërret kamarierin");
    expect(describeEvent({ event: "order_status_changed", status: "ready", order_id: "o1", table_number: 7 })?.kind).toBe("ready");
    expect(describeEvent({ event: "order_status_changed", status: "preparing" })).toBeNull();
    expect(describeEvent({ event: "menu_changed" })).toBeNull();
  });

  it("a replayed event is not counted twice", () => {
    const item = describeEvent({ event: "order_created", order_id: "o1", table_number: 7 })!;
    useStaffFeed.getState().push(item);
    useStaffFeed.getState().push({ ...item });
    expect(useStaffFeed.getState().items).toHaveLength(1);
    expect(useStaffFeed.getState().unread).toBe(1);
  });
});

describe("staff shell", () => {
  it("top bar: restaurant, live dot, notifications with a badge, theme, account", async () => {
    renderShell();
    expect(await screen.findByText("live page", {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByTestId("restaurant-block")).toBeTruthy();
    // No server in tests: the dot is never "live" (it may already have moved on to reconnecting)
    expect(screen.getByTestId("live-dot").dataset.state).toMatch(/^(connecting|reconnecting|offline)$/);
    act(() => useStaffFeed.getState().push(describeEvent({ event: "order_created", order_id: "o9", table_number: 3 })!));
    expect(screen.getByTestId("bell-badge").textContent).toBe("1");
    // A toast slides in for the new event
    expect(screen.getAllByText("Porosi e re · Tavolina 3").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Njoftimet/ }));
    const list = screen.getByRole("dialog", { name: "Njoftimet" });
    expect(within(list).getByText("Porosi e re · Tavolina 3")).toBeTruthy();
    expect(screen.queryByTestId("bell-badge")).toBeNull(); // opened = read
    fireEvent.click(screen.getByRole("button", { name: "Llogaria" }));
    expect(screen.getByRole("menu").textContent).toContain("Vesa Gashi");
  });

  it("switches to dark on staff screens only, remembers it, and leaves the page light on exit", async () => {
    const { unmount } = renderShell();
    await screen.findByText("live page", {}, { timeout: 4000 });
    expect(document.documentElement.classList.contains("staff-dark")).toBe(false);
    fireEvent.click(screen.getByTestId("theme-toggle"));
    expect(document.documentElement.classList.contains("staff-dark")).toBe(true);
    expect(localStorage.getItem("tablio-staff-theme")).toBe("dark");
    unmount(); // e.g. opening a guest tablet: always light
    expect(document.documentElement.classList.contains("staff-dark")).toBe(false);
    expect(nextPref("dark")).toBe("system");
    expect(nextPref("system")).toBe("light");
  });

  it("the sidebar folds to icons and stays folded", async () => {
    renderShell();
    await screen.findByText("live page", {}, { timeout: 4000 });
    const sidebar = screen.getByTestId("sidebar");
    expect(sidebar.dataset.slim).toBe("false");
    fireEvent.click(within(sidebar).getByRole("button", { name: "Ngushto menunë" }));
    expect(sidebar.dataset.slim).toBe("true");
    // Icons keep their names for screen readers and tooltips
    expect(within(sidebar).getByRole("link", { name: "Menyja" }).getAttribute("title")).toBe("Menyja");
    expect(localStorage.getItem("tablio-sidebar")).toBe("slim");
  });
});

describe("dates", () => {
  it("are Albanian even when the browser has no Albanian locale", () => {
    expect(sqDay(new Date(2026, 11, 8))).toBe("E martë, 8 dhjetor");
  });
});
