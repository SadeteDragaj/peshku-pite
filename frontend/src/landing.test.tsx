/* "/" – Tablio's brand site (hero, the three sections, sign-in) and, on a restaurant's own
 * subdomain, that restaurant's cover, name and staff entry points. */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "./pages/HomePage";
import { StaticTenant } from "./lib/tenantConfig";
import { tenantConfig } from "./test-tenant";

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { status: 404 }))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("landing page", () => {
  it("Tablio: a serif headline over the hero, the three sections and the way to sign in", () => {
    render(
      <StaticTenant config={null}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </StaticTenant>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Mikpritja, pa pritje." })).toBeTruthy();
    for (const id of ["tryeza", "kuzhina", "salla"]) expect(document.getElementById(id)).not.toBeNull();
    expect(screen.getAllByRole("link", { name: /Hyrja e stafit/ })[0].getAttribute("href")).toBe("/login");
    // The hero photograph is used when installed, over the drawn table
    expect(document.querySelector('img[src="/landing/hero.jpg"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("Peshku");
  });

  it("a restaurant's own subdomain: its cover photo, name and staff entry points", () => {
    const config = tenantConfig({ slug: "kafe-terra", name: "Kafe Terra", cover_image_url: "/media/k/cover.jpg", guest: { tagline: "Kafe dhe verë" } });
    const { container } = render(
      <StaticTenant config={config}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </StaticTenant>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Kafe Terra" })).toBeTruthy();
    expect(screen.getByText("Kafe dhe verë")).toBeTruthy();
    expect((container.querySelector('[style*="cover.jpg"]') as HTMLElement | null)?.style.backgroundImage).toContain("/media/k/cover.jpg");
    expect(screen.getByRole("link", { name: "Kuzhina" }).getAttribute("href")).toBe("/kafe-terra/kitchen");
  });
});
