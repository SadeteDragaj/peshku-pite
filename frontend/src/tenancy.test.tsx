/* Multi-tenancy on the client: old URLs keep working, paired tablets stay paired,
 * staff requests name their restaurant. */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LegacyRedirect } from "./App";
import { api } from "./lib/api";
import { legacySlug, setCurrentSlug } from "./lib/tenant";
import { useTablet } from "./features/tablet/store";

const LEGACY = "first-place"; // whatever the server says – nothing is written into the app

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

async function at(url: string) {
  cleanup();
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/t/:number/*" element={<LegacyRedirect />} />
        <Route path="/kitchen" element={<LegacyRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return (await screen.findByTestId("where")).textContent;
}

describe("pre-tenancy URLs", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => (url === "/api/guest/restaurant" ? json({ slug: LEGACY, name: "First" }) : json({}, 404))),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("send printed tablet links to the tenant the server names, keeping the key", async () => {
    expect(await at("/t/7?key=abc")).toBe(`/${LEGACY}/t/7?key=abc`);
    expect(await at("/t/7/menu?key=abc")).toBe(`/${LEGACY}/t/7/menu?key=abc`);
    expect(legacySlug()).toBe(LEGACY); // remembered: an offline reload still finds its way
  });
  it("send staff bookmarks to that tenant", async () => {
    expect(await at("/kitchen")).toBe(`/${LEGACY}/kitchen`);
  });
  it("work offline once the tenant is known", async () => {
    await at("/kitchen");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("offline"))));
    expect(await at("/t/3")).toBe(`/${LEGACY}/t/3`);
  });
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("tablet pairing", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn((url: string) =>
      url.includes("/menu") ? json([]) : url.endsWith("/tab") ? json({ orders: [], total: 0 }) :
      url.endsWith("/requests") ? json([]) :
      json({ id: "t7", number: 7, seats: 4, session_id: "s" }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("adopts the key a tablet stored before multi-tenancy", async () => {
    localStorage.setItem("pip.tableKey.7", "old-key");
    localStorage.setItem("tablio.legacySlug", LEGACY);
    await useTablet.getState().init(LEGACY, 7, null);
    expect(useTablet.getState().phase).toBe("ready");
    expect(localStorage.getItem(`tablio.tableKey.${LEGACY}.7`)).toBe("old-key");
    const [, init] = fetchMock.mock.calls.find(([url]) => url === `/api/guest/${LEGACY}/tables/7`)!;
    expect((init.headers as Record<string, string>)["X-Table-Key"]).toBe("old-key");
  });

  it("never offers that key to another restaurant's table 7", async () => {
    localStorage.setItem("pip.tableKey.7", "old-key");
    localStorage.setItem("tablio.legacySlug", LEGACY);
    await useTablet.getState().init("another-place", 7, null);
    expect(useTablet.getState().phase).toBe("badKey");
    // Nothing is asked with a key it doesn't have
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain("old-key");
  });

  it("keeps keys per restaurant", async () => {
    await useTablet.getState().init("another-place", 7, "their-key");
    expect(localStorage.getItem("tablio.tableKey.another-place.7")).toBe("their-key");
    expect(localStorage.getItem(`tablio.tableKey.${LEGACY}.7`)).toBeNull();
  });
});

describe("staff requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setCurrentSlug(null);
    localStorage.clear();
  });

  it("name the tenant of the screen", async () => {
    const fetchMock = vi.fn(() => json({}));
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("token", "t");
    setCurrentSlug("kafe-terra");
    await api.get("/orders/");
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers["X-Tenant"]).toBe("kafe-terra");
    expect(headers.Authorization).toBe("Bearer t");
    expect(headers["X-Restaurant"]).toBeUndefined();
    expect(headers["X-Branch"]).toBeUndefined();
  });
});
