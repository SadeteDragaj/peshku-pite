/* Tenant theming: contrast rule and suggestions, preview CSS variables,
 * heading fonts, image uploads. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageField } from "./features/staff/kit";
import { FONTS, fontOf } from "./features/tablet/fonts";
import { AA, INK, WHITE, buttonContrast, contrast, guestStyleCss, passingShades, surfaces, themeVars } from "./features/tablet/theme";
import { applyGuestStyle } from "./lib/tenantConfig";
import { photoSrcSet } from "./features/tablet/ui";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe("accent contrast", () => {
  it("passes lime and navy, refuses mid-grey and suggests shades that pass", () => {
    expect(buttonContrast("#C8F135")).toBeGreaterThanOrEqual(AA);
    expect(buttonContrast("#1B4D8C")).toBeGreaterThanOrEqual(AA);
    expect(buttonContrast("#7A7A7A")).toBeLessThan(AA);
    const [dark, light] = passingShades("#7A7A7A");
    expect(contrast(dark, WHITE)).toBeGreaterThanOrEqual(AA);
    expect(contrast(light, INK)).toBeGreaterThanOrEqual(AA);
  });
});

describe("theme variables (branding preview)", () => {
  it("give the accent, the text that reads on it, and the heading font", () => {
    const vars = themeVars("#1B4D8C", "lora") as Record<string, string>;
    expect(vars["--g-accent"]).toBe("#1B4D8C");
    expect(vars["--g-accent-ink"]).toBe(WHITE);
    expect(vars["--g-font-display"]).toContain("Lora");
  });

  it("fall back to the platform font for unknown keys", () => {
    expect(fontOf("comic-sans").key).toBe("fraunces");
    expect((themeVars(null, "fraunces") as Record<string, string>)["--g-font-display"]).toContain("Fraunces");
    expect(FONTS.map((f) => f.name)).toEqual(["Outfit", "Sora", "Inter", "Fraunces", "Lora", "DM Serif Display", "Newsreader", "Cormorant Garamond"]);
  });
});

describe("guest app style", () => {
  it("derives cards, lines and muted text that stay readable", () => {
    for (const [bg, text] of [["#E7E4DB", "#171B19"], ["#171B19", "#E7E4DB"], ["#FFFFFF", "#3F4A3A"]]) {
      const s = surfaces(bg, text);
      expect(contrast(s.ink, s.bg)).toBeGreaterThanOrEqual(AA);
      expect(contrast(s.muted, s.bg)).toBeGreaterThanOrEqual(AA);
      expect(contrast(s.muted, s.card)).toBeGreaterThanOrEqual(AA);
      expect(contrast(s.faint, s.bg)).toBeGreaterThanOrEqual(3);
      expect(s.muted).not.toBe(s.ink); // there is room to soften it
    }
  });

  it("adds nothing for Tablio's default look and only what was chosen otherwise", () => {
    expect(guestStyleCss(undefined)).toBe("");
    expect(guestStyleCss({ corners: "rounded", shadows: true })).toBe("");
    const css = guestStyleCss({ corners: "square", shadows: false }, "", "'DM Mono', monospace");
    expect(css).toContain(":root .kiosk {");
    expect(css).toContain("--g-r-pill: 2px");
    expect(css).toContain("--g-shadow-soft: 0 0 0 1px");
    expect(css).toContain(":root .kiosk .label-caps { font-family: 'DM Mono', monospace");
    expect(css).not.toContain("--t-bg");
    expect(css).not.toContain(".font-display");
  });

  it("puts the style on the page and takes it away again", () => {
    applyGuestStyle({ background: "#E7E4DB", text: "#171B19", corners: "soft", shadows: true, body_font: "instrument-sans", label_font: "body", heading_weight: "light" });
    const el = document.getElementById("tenant-guest-style")!;
    expect(el.textContent).toContain("--t-bg: 231 228 219");
    expect(el.textContent).toContain("font-family: 'Instrument Sans Variable'");
    expect(el.textContent).toContain("font-weight: 300 !important");
    applyGuestStyle(undefined);
    expect(document.getElementById("tenant-guest-style")).toBeNull();
  });
});

describe("dish photos", () => {
  it("use the small copy only for uploaded photos", () => {
    expect(photoSrcSet("/media/r1/item/AbC123.webp")).toBe("/media/r1/item/AbC123-480.webp 480w, /media/r1/item/AbC123.webp 1200w");
    expect(photoSrcSet("https://cdn.example.com/a.jpg")).toBeUndefined();
  });
});

function Harness() {
  const [url, setUrl] = useState("");
  return (
    <>
      <ImageField label="Foto" kind="item" value={url} onChange={setUrl} />
      <output data-testid="url">{url}</output>
    </>
  );
}

describe("image upload", () => {
  it("sends the file as multipart to the restaurant's media and keeps the returned URL", async () => {
    localStorage.setItem("token", "t");
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => json({ url: "/media/r1/item/xyz.webp", width: 512, height: 512, bytes: 900 }, 201));
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness />);
    const file = new File([new Uint8Array([137, 80, 78, 71])], "dish.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Foto: zgjidh skedarin"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("url").textContent).toBe("/media/r1/item/xyz.webp"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/media/item");
    expect(init!.body).toBeInstanceOf(FormData);
    expect((init!.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  it("refuses other file types before uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness />);
    const gif = new File(["GIF89a"], "a.gif", { type: "image/gif" });
    fireEvent.change(screen.getByLabelText("Foto: zgjidh skedarin"), { target: { files: [gif] } });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
