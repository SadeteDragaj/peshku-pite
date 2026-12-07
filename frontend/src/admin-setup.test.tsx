/* Admin setup pages: tables & QR, branding with live preview (the tenant's configuration). */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import TablesPage from "./features/admin/TablesPage";
import BrandingPage from "./features/admin/BrandingPage";
import { TenantProvider } from "./lib/tenantConfig";
import { tenantConfig } from "./test-tenant";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const ME = {
  id: "u1",
  email: "o@place.al",
  full_name: "Owner",
  role: "owner",
  restaurant: { id: "r1", slug: "place", name: "Place" },
  permissions: ["manage_tables", "branding", "orders_view", "reports"],
  is_device: false,
};

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];

/** Answers by path; *routes* entries win over the defaults. */
function stubApi(routes: Record<string, (c: Call) => Promise<Response>>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const c: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : undefined };
      calls.push(c);
      const path = url.replace(/^\/api/, "").split("?")[0];
      const key = `${c.method} ${path}`;
      if (routes[key]) return routes[key](c);
      if (path === "/auth/me") return json(ME);
      return json([]);
    }),
  );
}

function renderAt(sub: string, page: JSX.Element) {
  return render(
    <MemoryRouter initialEntries={[`/place/admin/${sub}`]}>
      <Routes>
        <Route path={`/:slug/admin/${sub}`} element={<TenantProvider slug="place">{page}</TenantProvider>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "t");
  setCurrentSlug("place");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:qr"), revokeObjectURL: vi.fn() }));
  // download() clicks a link to save the file; jsdom can't navigate
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setCurrentSlug(null);
  cleanup();
});

describe("Tavolinat & QR", () => {
  const tables = [
    { id: "a", number: 7, seats: 4, occupied: false, assigned_waiter_id: null, ordering_paused: false, zone_id: "z1" },
    { id: "b", number: 3, seats: 2, occupied: false, assigned_waiter_id: null, ordering_paused: false, zone_id: null },
  ];
  const routes = {
    "GET /tables/": () => json(tables),
    "GET /tables/zones": () => json([{ id: "z1", name: "Salla", sort_order: 0 }]),
    "GET /tables/tablets": () =>
      json([
        { number: 7, device_key: "k7", tablet_path: "/place/t/7?key=k7" },
        { number: 3, device_key: "k3", tablet_path: "/place/t/3?key=k3" },
      ]),
    "GET /tables/a/qr.svg": () => Promise.resolve(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } })),
    "GET /tables/b/qr.svg": () => Promise.resolve(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } })),
    "GET /tables/qr.pdf": () => Promise.resolve(new Response("%PDF", { headers: { "Content-Type": "application/pdf" } })),
    "POST /tables/zones": (c: Call) => json({ id: "z2", name: (c.body as { name: string }).name, sort_order: 1, branch_id: "br" }, 201),
  };

  it("lists the tables with their zones and guest links", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    expect(await screen.findByRole("button", { name: "Tavolina 7" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tavolina 3" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Salla · 1" })).toBeTruthy();
    expect(screen.getByText("/place/t/7")).toBeTruthy();
    // The first table is selected: its link and its QR preview
    await waitFor(() => expect((screen.getByLabelText("Lidhja e tavolinës") as HTMLInputElement).value).toBe(`${window.location.origin}/place/t/7?key=k7`));
    expect(await screen.findByAltText("Kodi QR i tavolinës 7")).toBeTruthy();
    expect(calls.some((c) => c.url.includes("/tables/a/qr.svg?base=" + encodeURIComponent(window.location.origin)))).toBe(true);
  });

  it("creates a zone", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    await screen.findByRole("button", { name: "Tavolina 7" });
    fireEvent.click(screen.getByRole("button", { name: "+ Zonë" }));
    fireEvent.change(screen.getByLabelText("Emri i zonës së re"), { target: { value: "Tarraca" } });
    fireEvent.click(screen.getByRole("button", { name: "Shto zonën" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url === "/api/tables/zones")?.body).toEqual({ name: "Tarraca", sort_order: 1 }));
  });

  it("downloads every QR card as one PDF for this address", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    await screen.findByRole("button", { name: "Tavolina 7" });
    fireEvent.click(screen.getByRole("button", { name: "Shkarko të gjitha QR (PDF)" }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/tables/qr.pdf"))).toBe(true));
    const url = new URL(calls.find((c) => c.url.startsWith("/api/tables/qr.pdf"))!.url, "http://x");
    expect(url.searchParams.get("base")).toBe(window.location.origin);
    expect(url.searchParams.get("layout")).toBe("a6");
    expect(url.searchParams.get("table_ids")).toBeNull();
  });

  it("downloads one table's card", async () => {
    stubApi(routes);
    renderAt("tables", <TablesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Tavolina 3" }));
    fireEvent.click(screen.getByLabelText(/6 në një fletë A4/));
    fireEvent.click(screen.getByRole("button", { name: "Shkarko kartën e T3" }));
    await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/tables/qr.pdf"))).toBe(true));
    const url = new URL(calls.find((c) => c.url.startsWith("/api/tables/qr.pdf"))!.url, "http://x");
    expect(url.searchParams.get("table_ids")).toBe("b");
    expect(url.searchParams.get("layout")).toBe("sheet");
  });

  it("shows an error with retry when the tables don't load", async () => {
    stubApi({ "GET /tables/": () => json({ detail: "boom" }, 500) });
    renderAt("tables", <TablesPage />);
    expect(await screen.findByText("Provo sërish")).toBeTruthy();
  });
});

describe("Pamja e markës", () => {
  const config = tenantConfig({
    slug: "place",
    name: "Place",
    guest: { tagline: "Peshk i freskët", intro: { sq: "Mirë se erdhët", en: "Welcome" } },
  });
  const routes = {
    "GET /tenant/config": () => json(config),
    "PUT /restaurant/branding": (c: Call) => {
      const b = c.body as Record<string, string>;
      return json({ ...config, ...b, name: b.name ?? config.name });
    },
  };

  it("previews the new name as you type and publishes only what changed", async () => {
    stubApi(routes);
    renderAt("branding", <BrandingPage />);
    const name = (await screen.findByLabelText("Emri që shohin mysafirët")) as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe("Place"));
    const publish = screen.getByRole("button", { name: "Publiko ndryshimet" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    const preview = screen.getByTestId("branding-preview");
    expect(within(preview).getByText("Mirë se erdhët")).toBeTruthy();

    fireEvent.change(name, { target: { value: "Kafe Terra" } });
    expect(screen.getByTestId("preview-name").textContent).toBe("Kafe Terra");
    expect(publish.disabled).toBe(false);

    fireEvent.click(publish);
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ name: "Kafe Terra" });
    await waitFor(() => expect(publish.disabled).toBe(true));
    // The reply is the new configuration: the page title follows at once, no reload
    await waitFor(() => expect(document.title).toBe("Kafe Terra"));
  });

  it("won't publish an accent that fails WCAG AA, offers passing shades, and sends the font", async () => {
    stubApi(routes);
    renderAt("branding", <BrandingPage />);
    const hex = (await screen.findByLabelText("Ngjyra (hex)")) as HTMLInputElement;
    const publish = screen.getByRole("button", { name: "Publiko ndryshimet" }) as HTMLButtonElement;
    fireEvent.change(hex, { target: { value: "#7A7A7A" } });
    expect(screen.getByText(/Nuk publikohet/)).toBeTruthy();
    expect(publish.disabled).toBe(true);
    const suggestion = screen.getAllByRole("button").find((b) => /^#[0-9A-F]{6}$/.test(b.textContent ?? ""))!;
    fireEvent.click(suggestion);
    expect(publish.disabled).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: /Fraunces/ }));
    fireEvent.click(publish);
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const sent = calls.find((c) => c.method === "PUT")!.body as Record<string, string>;
    expect(sent.font_family).toBe("fraunces");
    expect(sent.accent_color).toBe(suggestion.textContent);
  });

  it("sends the primary and secondary colours, and refuses one that isn't #RRGGBB", async () => {
    stubApi(routes);
    renderAt("branding", <BrandingPage />);
    const primary = (await screen.findAllByRole("textbox")).find((i) => (i as HTMLInputElement).value === "#1F3A8A") as HTMLInputElement;
    const publish = screen.getByRole("button", { name: "Publiko ndryshimet" }) as HTMLButtonElement;
    fireEvent.change(primary, { target: { value: "navy" } });
    expect(publish.disabled).toBe(true);
    fireEvent.change(primary, { target: { value: "#183a3d" } });
    fireEvent.click(publish);
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ primary_color: "#183A3D" });
    await waitFor(() => expect(document.documentElement.style.getPropertyValue("--color-primary")).toBe("#183A3D"));
  });

  it("switches the preview language and resets unpublished edits", async () => {
    stubApi(routes);
    renderAt("branding", <BrandingPage />);
    const name = (await screen.findByLabelText("Emri që shohin mysafirët")) as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe("Place"));
    const langs = screen.getByRole("group", { name: "Gjuha e parapamjes" });
    fireEvent.click(within(langs).getByRole("button", { name: "EN" }));
    expect(within(screen.getByTestId("branding-preview")).getByText("Welcome")).toBeTruthy();

    fireEvent.change(name, { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "Anulo ndryshimet" }));
    expect(name.value).toBe("Place");
  });
});
