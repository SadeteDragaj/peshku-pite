/* Multi-tenancy on the client: old URLs keep working, paired tablets stay paired,
 * staff requests name their restaurant. */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LegacyRedirect } from "./App";
import { api } from "./lib/api";
import { LEGACY_SLUG, setCurrentSlug } from "./lib/tenant";
import { useTablet } from "./features/tablet/store";

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function at(url: string) {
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
  return screen.getByTestId("where").textContent;
}

describe("pre-tenancy URLs", () => {
  it("send printed tablet links to the legacy restaurant, keeping the key", () => {
    expect(at("/t/7?key=abc")).toBe(`/${LEGACY_SLUG}/t/7?key=abc`);
    expect(at("/t/7/menu?key=abc")).toBe(`/${LEGACY_SLUG}/t/7/menu?key=abc`);
  });
  it("send staff bookmarks to the legacy restaurant", () => {
    expect(at("/kitchen")).toBe(`/${LEGACY_SLUG}/kitchen`);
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
      url.endsWith("/requests") ? json([]) : url.endsWith("/restaurant") ? json({ name: "X", slug: "x", branding: {} }) :
      json({ id: "t7", number: 7, seats: 4, session_id: "s" }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("adopts the key a tablet stored before multi-tenancy", async () => {
    localStorage.setItem("pip.tableKey.7", "old-key");
    await useTablet.getState().init(LEGACY_SLUG, 7, null);
    expect(useTablet.getState().phase).toBe("ready");
    expect(localStorage.getItem(`tablio.tableKey.${LEGACY_SLUG}.7`)).toBe("old-key");
    const [, init] = fetchMock.mock.calls.find(([url]) => url === `/api/guest/${LEGACY_SLUG}/tables/7`)!;
    expect((init.headers as Record<string, string>)["X-Table-Key"]).toBe("old-key");
  });

  it("never offers that key to another restaurant's table 7", async () => {
    localStorage.setItem("pip.tableKey.7", "old-key");
    await useTablet.getState().init("another-place", 7, null);
    expect(useTablet.getState().phase).toBe("badKey");
    // Only the public restaurant info (for the welcome screen) is fetched, and never with a key
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/guest/another-place/restaurant"]);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain("old-key");
  });

  it("keeps keys per restaurant", async () => {
    await useTablet.getState().init("another-place", 7, "their-key");
    expect(localStorage.getItem("tablio.tableKey.another-place.7")).toBe("their-key");
    expect(localStorage.getItem(`tablio.tableKey.${LEGACY_SLUG}.7`)).toBeNull();
  });
});

describe("staff requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setCurrentSlug(null);
    localStorage.clear();
  });

  it("name the restaurant of the screen", async () => {
    const fetchMock = vi.fn(() => json({}));
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("token", "t");
    setCurrentSlug("peshku-i-pite");
    await api.get("/orders/");
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers["X-Restaurant"]).toBe("peshku-i-pite");
    expect(headers.Authorization).toBe("Bearer t");
  });
});
