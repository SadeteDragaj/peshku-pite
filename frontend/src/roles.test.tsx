/* Roles on the client: where each role lands, what it is offered, branch switcher header,
 * kitchen-display pairing. The API enforces all of it regardless; these keep the UI honest. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, currentBranch, setCurrentBranch } from "./lib/api";
import { setCurrentSlug } from "./lib/tenant";
import { HOME_BY_ROLE, currentRole, isDevice } from "./features/staff/StaffShell";
import OrderCard from "./features/kds/OrderCard";
import PairPage from "./pages/PairPage";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

/** An unsigned JWT-shaped token: the client only reads the payload. */
const fakeToken = (payload: object) => `x.${btoa(JSON.stringify(payload))}.y`;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  setCurrentSlug(null);
  cleanup();
});

describe("landing per role", () => {
  it("sends each role to its own screen", () => {
    expect(HOME_BY_ROLE.owner).toBe("manager");
    expect(HOME_BY_ROLE.manager).toBe("manager");
    expect(HOME_BY_ROLE.waiter).toBe("waiter");
    expect(HOME_BY_ROLE.kitchen).toBe("kitchen");
  });

  it("treats a token from before owner/manager existed as the owner", () => {
    localStorage.setItem("token", fakeToken({ role: "admin", rs: "x" }));
    expect(currentRole()).toBe("owner");
  });

  it("recognises a paired kitchen display", () => {
    localStorage.setItem("token", fakeToken({ type: "device", role: "kitchen", rs: "x" }));
    expect(isDevice()).toBe(true);
    expect(currentRole()).toBe("kitchen");
  });
});

describe("kitchen tickets", () => {
  const order = { id: "o1", table_id: "t", table_number: 7, status: "pending", notes: "", created_at: new Date().toISOString(), items: [] } as never;

  it("offer Start to the kitchen, only show progress to waiters", () => {
    const { unmount } = render(<OrderCard order={order} onUpdateStatus={() => {}} />);
    expect(screen.getByRole("button", { name: "Fillo përgatitjen" })).toBeTruthy();
    unmount();
    render(<OrderCard order={order} onUpdateStatus={() => {}} canPrep={false} />);
    expect(screen.queryByRole("button", { name: "Fillo përgatitjen" })).toBeNull();
    expect(screen.getByText("Në radhë")).toBeTruthy();
  });
});

describe("branch switcher", () => {
  it("sends the picked branch, and forgets it when it is no longer ours", async () => {
    localStorage.setItem("token", "t");
    setCurrentSlug("place");
    setCurrentBranch("place", "b2");
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => json({ detail: "Not your branch" }, 403))
      .mockImplementationOnce(() => json([]));
    vi.stubGlobal("fetch", fetchMock);
    await api.get("/orders/");
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>)["X-Branch"]).toBe("b2");
    expect((fetchMock.mock.calls[1][1].headers as Record<string, string>)["X-Branch"]).toBeUndefined();
    expect(currentBranch("place")).toBeNull();
  });

  it("does not drop the branch on an ordinary permission refusal", async () => {
    localStorage.setItem("token", "t");
    setCurrentSlug("place");
    setCurrentBranch("place", "b2");
    vi.stubGlobal("fetch", vi.fn(() => json({ detail: "Insufficient permissions" }, 403)));
    await expect(api.get("/manager/staff")).rejects.toThrow("Insufficient permissions");
    expect(currentBranch("place")).toBe("b2");
  });
});

describe("pairing a kitchen display", () => {
  function Where() {
    const l = useLocation();
    return <p data-testid="where">{l.pathname}</p>;
  }

  it("stores the device token (no refresh token) and opens the kitchen", async () => {
    localStorage.setItem("refresh_token", "someone-elses");
    const fetchMock = vi.fn(() => json({ kind: "kitchen", restaurant_slug: "place", device_token: "dev-token" }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <MemoryRouter initialEntries={["/place/pair"]}>
        <Routes>
          <Route path="/:slug/pair" element={<PairPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Kodi i lidhjes"), { target: { value: "abcd-efgh" } });
    fireEvent.click(screen.getByRole("button", { name: "Lidh" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/place/kitchen"));
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({
      restaurant: "place",
      code: "ABCD-EFGH",
    });
    expect(localStorage.getItem("token")).toBe("dev-token");
    expect(localStorage.getItem("refresh_token")).toBeNull();
  });
});
