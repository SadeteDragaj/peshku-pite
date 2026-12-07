/* The tenant configuration on the page: loaded once, applied as CSS variables, title and favicon;
 * features that are off hide their UI; a tablet that reloads offline keeps its look. */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TenantProvider, StaticTenant, useTenant } from "./lib/tenantConfig";
import { useTablet } from "./features/tablet/store";
import { CallWaiterButton, LangToggle, AllergenTags } from "./features/tablet/ui";
import ServiceSheet from "./features/tablet/ServiceSheet";
import { tenantConfig } from "./test-tenant";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const KAFE = tenantConfig({
  slug: "kafe-terra",
  name: "Kafe Terra",
  logo_url: "/media/t1/logo/a.png",
  favicon_url: "/media/t1/logo/fav.png",
  primary_color: "#7A3E2B",
  secondary_color: "#2F8C83",
  accent_color: "#F4B400",
  font_family: "lora",
  font_stack: "'Lora Variable', 'Lora', Georgia, serif",
});

function Probe() {
  const t = useTenant();
  return <p data-testid="probe">{`${t.status}|${t.config?.name ?? ""}|${t.features.ratings}`}</p>;
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  document.title = "";
  document.head.querySelectorAll("link[rel='icon']").forEach((l) => l.remove());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("TenantProvider", () => {
  it("loads the configuration once and puts it on the page", async () => {
    fetchMock = vi.fn(() => json(KAFE));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <TenantProvider slug="kafe-terra">
        <Probe />
        <Probe />
      </TenantProvider>,
    );
    await waitFor(() => expect(screen.getAllByTestId("probe")[0].textContent).toBe("ready|Kafe Terra|true"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/tenant/config?slug=kafe-terra");
    const root = document.documentElement.style;
    expect(root.getPropertyValue("--color-primary")).toBe("#7A3E2B");
    expect(root.getPropertyValue("--color-secondary")).toBe("#2F8C83");
    expect(root.getPropertyValue("--color-accent")).toBe("#F4B400");
    expect(root.getPropertyValue("--font-family")).toContain("Lora");
    expect(root.getPropertyValue("--g-accent")).toBe("#F4B400");
    expect(document.title).toBe("Kafe Terra");
    expect(document.querySelector<HTMLLinkElement>("link[rel='icon']")!.getAttribute("href")).toBe("/media/t1/logo/fav.png");
  });

  it("without a slug asks for the host's tenant, and shows the platform look when there is none", async () => {
    fetchMock = vi.fn(() => json({ detail: "tenant_not_found" }, 404));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <TenantProvider slug={null}>
        <Probe />
      </TenantProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("missing||true"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/tenant/config");
    expect(document.title).toBe("Tablio");
    expect(document.querySelector("link[rel='icon']")).toBeNull();
  });

  it("an inactive tenant says so", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ detail: "tenant_inactive" }, 403)));
    render(
      <TenantProvider slug="kafe-terra">
        <Probe />
      </TenantProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("inactive||true"));
  });

  it("keeps the last configuration for an offline reload, and retries", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json(KAFE)));
    render(
      <TenantProvider slug="kafe-terra">
        <Probe />
      </TenantProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("ready|Kafe Terra|true"));
    cleanup();
    document.title = "";
    const offline = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    vi.stubGlobal("fetch", offline);
    render(
      <TenantProvider slug="kafe-terra">
        <Probe />
      </TenantProvider>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("ready|Kafe Terra|true"); // at once, from storage
    await waitFor(() => expect(document.title).toBe("Kafe Terra"));
    await waitFor(() => expect(offline).toHaveBeenCalledTimes(1));
  });
});

describe("features switched off", () => {
  const off = tenantConfig({
    features: {
      call_waiter: false,
      request_bill: false,
      ratings: false,
      allergens: false,
      english_menu: false,
      tablet_pairing: false,
      analytics: false,
      inventory: false,
    },
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => json([])));
    useTablet.setState({ slug: "te-ura", tableNumber: 7, key: "k", requests: [], tab: { table_number: 7, session_id: "s", orders: [], total: 12 } as never });
  });

  it("hide the waiter call, the language switch and allergen labels", () => {
    render(
      <StaticTenant config={off}>
        <CallWaiterButton />
        <LangToggle />
        <AllergenTags codes={["gluten"]} />
      </StaticTenant>,
    );
    expect(screen.queryByRole("button", { name: "Thirr kamarierin" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Gjuha / Language" })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("show them when on", () => {
    render(
      <StaticTenant config={tenantConfig()}>
        <CallWaiterButton />
        <LangToggle />
        <AllergenTags codes={["gluten"]} />
      </StaticTenant>,
    );
    expect(screen.getByRole("group", { name: "Gjuha / Language" })).toBeTruthy();
    expect(screen.getByRole("list")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Thirr kamarierin" })).toBeTruthy();
  });

  it("hide the bill request and waiter tiles in the service panel", () => {
    const sheet = (config: ReturnType<typeof tenantConfig>) =>
      render(
        <MemoryRouter>
          <StaticTenant config={config}>
            <ServiceSheet />
          </StaticTenant>
        </MemoryRouter>,
      );
    sheet(tenantConfig());
    expect(screen.getByRole("button", { name: /Dërgo kërkesën/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Thirr kamarierin/ })).toBeTruthy();
    cleanup();
    sheet(off);
    expect(screen.queryByRole("button", { name: /Dërgo kërkesën/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Thirr kamarierin/ })).toBeNull();
    expect(screen.getByText("Shiko ose ndaje llogarinë")).toBeTruthy(); // the tab itself stays
  });

  it("an English menu switched off keeps the tablet in Albanian", () => {
    useTablet.setState({ restaurant: null, lang: "en" });
    useTablet.getState().setRestaurant({ ...off, default_language: "en" });
    expect(useTablet.getState().lang).toBe("sq");
  });
});
