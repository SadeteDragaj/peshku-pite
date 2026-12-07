/* Phase 7 – sign-up (steps 1–2) and the owner's set-up wizard (steps 3–7). */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSlug } from "./lib/tenant";
import SignupPage from "./features/onboarding/SignupPage";
import OnboardingWizard, { type OnboardingStatus } from "./features/onboarding/OnboardingWizard";
import { slugify } from "./features/onboarding/shared";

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
      return handler ? handler(c) : json([]);
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setCurrentSlug(null);
  cleanup();
});

function renderSignup() {
  return render(
    <MemoryRouter initialEntries={["/signup"]}>
      <Routes>
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/:slug/onboarding" element={<p>wizard</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillAccount() {
  fireEvent.change(screen.getByLabelText("Emri juaj"), { target: { value: "Arta Hoxha" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "arta@furra.al" } });
  fireEvent.change(screen.getByLabelText(/Fjalëkalimi/), { target: { value: "StrongPass1!" } });
  fireEvent.click(screen.getByRole("button", { name: "Vazhdo" }));
  fireEvent.change(await screen.findByLabelText("Emri i restorantit"), { target: { value: "Furra e Lagjes – Tiranë" } });
}

describe("slugify", () => {
  it("matches the server's rule", () => {
    expect(slugify("Furra e Lagjes – Tiranë")).toBe("furra-e-lagjes-tirane");
    expect(slugify("  Çajtore Ëmbël!! ")).toBe("cajtore-embel");
  });
});

describe("sign-up", () => {
  it("makes the address from the name, checks it, creates the restaurant and opens the wizard", async () => {
    stubApi({
      "GET /onboarding/slug": (c) => json({ slug: new URL(c.url, "http://x").searchParams.get("slug"), available: true, reason: "", suggestion: "" }),
      "POST /onboarding/signup": () => json({ access_token: "acc", refresh_token: "ref", role: "owner", restaurant_slug: "furra-e-lagjes-tirane" }, 201),
    });
    renderSignup();
    await fillAccount();
    const slug = screen.getByRole("textbox", { name: /Adresa në Tablio/ }) as HTMLInputElement;
    expect(slug.value).toBe("furra-e-lagjes-tirane");
    expect(await screen.findByText("✓ E lirë")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Krijo restorantin" }));
    expect(await screen.findByText("wizard")).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      full_name: "Arta Hoxha",
      email: "arta@furra.al",
      restaurant_name: "Furra e Lagjes – Tiranë",
      slug: "furra-e-lagjes-tirane",
      currency: "EUR",
      default_language: "sq",
    });
    expect(localStorage.getItem("token")).toBe("acc");
  });

  it("offers a free address when the one typed is taken", async () => {
    stubApi({
      "GET /onboarding/slug": (c) => {
        const slug = new URL(c.url, "http://x").searchParams.get("slug");
        return slug === "furra-e-lagjes-tirane"
          ? json({ slug, available: false, reason: "taken", suggestion: "furra-e-lagjes-tirane-2" })
          : json({ slug, available: true, reason: "", suggestion: "" });
      },
    });
    renderSignup();
    await fillAccount();
    expect(await screen.findByText(/Kjo adresë është e zënë/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Krijo restorantin" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Përdor furra-e-lagjes-tirane-2" }));
    expect((screen.getByRole("textbox", { name: /Adresa në Tablio/ }) as HTMLInputElement).value).toBe("furra-e-lagjes-tirane-2");
    expect(await screen.findByText("✓ E lirë")).toBeTruthy();
  });

  it("sends someone with an existing account back to enter its password", async () => {
    stubApi({
      "GET /onboarding/slug": (c) => json({ slug: new URL(c.url, "http://x").searchParams.get("slug"), available: true, reason: "", suggestion: "" }),
      "POST /onboarding/signup": () => json({ detail: { code: "email_registered" } }, 409),
    });
    renderSignup();
    await fillAccount();
    await screen.findByText("✓ E lirë");
    fireEvent.click(screen.getByRole("button", { name: "Krijo restorantin" }));
    expect(await screen.findByText(/ka tashmë një llogari/)).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy(); // back on step 1
  });
});

/* ------------------------------------------------------------------ the wizard */

const ME = {
  id: "u1",
  email: "arta@furra.al",
  full_name: "Arta",
  role: "owner",
  restaurant: { id: "r1", slug: "furra", name: "Furra e Lagjes", status: "trial", live: false },
  permissions: ["onboarding", "branding", "edit_menu", "manage_tables"],
  is_device: false,
};

const status = (over: Partial<OnboardingStatus> = {}): OnboardingStatus => ({
  step: 3,
  live: false,
  live_at: null,
  trial_ends_at: null,
  checklist: { branding: false, categories: 0, items: 0, zones: 0, tables: 0, qr_downloaded: false },
  can_go_live: false,
  missing: ["menu", "tables"],
  ...over,
});

function renderWizard() {
  localStorage.setItem("token", "t");
  setCurrentSlug("furra");
  return render(
    <MemoryRouter initialEntries={["/furra/onboarding"]}>
      <Routes>
        <Route path="/:slug/onboarding" element={<OnboardingWizard />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("set-up wizard", () => {
  it("resumes at the saved step and adds categories and a first dish", async () => {
    let cats: { id: string; name: string }[] = [];
    let items: { id: string; name: string; price: number; category_id: string }[] = [];
    stubApi({
      "GET /auth/me": () => json(ME),
      "GET /onboarding/status": () => json(status({ step: 4 })),
      "PUT /onboarding/step": (c) => json(status({ step: (c.body as { step: number }).step })),
      "GET /menu/categories": () => json(cats),
      "GET /menu/items": () => json(items),
      "POST /menu/categories": (c) => {
        cats = [...cats, { id: "c1", name: (c.body as { name: string }).name }];
        return json(cats[0], 201);
      },
      "POST /menu/items": (c) => {
        const b = c.body as { name: string; price: number; category_id: string };
        items = [{ id: "i1", ...b }];
        return json(items[0], 201);
      },
    });
    renderWizard();
    expect(await screen.findByText("Kategoritë dhe pjatat e para")).toBeTruthy();
    const next = screen.getByRole("button", { name: "Vazhdo" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true); // no dish yet
    fireEvent.click(screen.getByRole("button", { name: "+ Pica" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/menu/categories")).toBe(true));
    fireEvent.change(await screen.findByLabelText("Emri i pjatës"), { target: { value: "Margarita" } });
    fireEvent.change(screen.getByLabelText("Çmimi"), { target: { value: "7,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Shto pjatën" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/menu/items" && c.method === "POST")?.body).toEqual({ category_id: "c1", name: "Margarita", price: 7.5 }));
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
    expect(await screen.findByText("Tavolinat dhe zonat")).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT" && (c.body as { step: number }).step === 5)).toBe(true);
  });

  it("adds numbered tables after the existing ones", async () => {
    stubApi({
      "GET /auth/me": () => json(ME),
      "GET /onboarding/status": () => json(status({ step: 5 })),
      "GET /tables/": () => json([{ id: "t1", number: 1, seats: 4, zone_id: null }]),
      "GET /tables/zones": () => json([{ id: "z1", name: "Salla" }]),
      "POST /tables/bulk": () => json([], 201),
    });
    renderWizard();
    fireEvent.change(await screen.findByLabelText("Sa tavolina"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Zona"), { target: { value: "z1" } });
    fireEvent.click(screen.getByRole("button", { name: "Shto T2–T9" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/tables/bulk")?.body).toEqual({ from_number: 2, count: 8, seats: 4, zone_id: "z1" }));
  });

  it("goes live from the checklist", async () => {
    stubApi({
      "GET /auth/me": () => json(ME),
      "GET /onboarding/status": () =>
        json(status({ step: 7, can_go_live: true, missing: [], checklist: { branding: true, categories: 2, items: 5, zones: 1, tables: 10, qr_downloaded: true } })),
      "POST /onboarding/go-live": () => json(status({ step: 7, live: true, live_at: "2026-12-06T10:00:00Z", can_go_live: true, missing: [] })),
      "GET /tables/tablets": () => json([{ number: 1, device_key: "k", tablet_path: "/furra/t/1?key=k" }]),
    });
    renderWizard();
    expect(await screen.findByText("2 kategori · 5 pjata")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hap restorantin" }));
    expect(await screen.findByText(/është live/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Provo menynë e T1" }).getAttribute("href")).toBe("/furra/t/1?key=k");
  });

  it("won't go live without a dish and a table", async () => {
    stubApi({
      "GET /auth/me": () => json(ME),
      "GET /onboarding/status": () => json(status({ step: 7 })),
    });
    renderWizard();
    const live = (await screen.findByRole("button", { name: "Hap restorantin" })) as HTMLButtonElement;
    expect(live.disabled).toBe(true);
    expect(screen.getByText(/Duhen të paktën një pjatë dhe një tavolinë/)).toBeTruthy();
  });
});
