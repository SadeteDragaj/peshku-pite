/* Phase 6 – tenant theming: contrast rule and suggestions, server theme → CSS variables,
 * heading fonts, image uploads. */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageField } from "./features/staff/kit";
import { FONTS, fontOf } from "./features/tablet/fonts";
import { AA, INK, WHITE, buttonContrast, contrast, passingShades, themeVars } from "./features/tablet/theme";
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

describe("theme variables", () => {
  it("use the server's theme as sent, including the heading font", () => {
    const vars = themeVars({ accent: "#000000" }, {
      accent: "#1B4D8C",
      accent_ink: WHITE,
      accent_tint: "#D1DBE8",
      contrast: 8.6,
      font: "lora",
      font_family: "'Lora Variable', 'Lora', Georgia, serif",
      logo_url: "",
      cover_url: "",
    }) as Record<string, string>;
    expect(vars["--g-accent"]).toBe("#1B4D8C");
    expect(vars["--g-accent-ink"]).toBe(WHITE);
    expect(vars["--g-font-display"]).toContain("Lora");
  });

  it("fall back to the platform font for unknown keys", () => {
    expect(fontOf("comic-sans").key).toBe("outfit");
    expect((themeVars({ font: "fraunces" }) as Record<string, string>)["--g-font-display"]).toContain("Fraunces");
    expect(FONTS.map((f) => f.name)).toEqual(["Outfit", "Sora", "Inter", "Fraunces", "Lora", "DM Serif Display"]);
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
      <ImageField label="Logo" kind="logo" value={url} onChange={setUrl} />
      <output data-testid="url">{url}</output>
    </>
  );
}

describe("image upload", () => {
  it("sends the file as multipart to the restaurant's media and keeps the returned URL", async () => {
    localStorage.setItem("token", "t");
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => json({ url: "/media/r1/logo/xyz.webp", width: 512, height: 512, bytes: 900 }, 201));
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness />);
    const file = new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Logo: zgjidh skedarin"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("url").textContent).toBe("/media/r1/logo/xyz.webp"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/media/logo");
    expect(init!.body).toBeInstanceOf(FormData);
    expect((init!.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  it("refuses other file types before uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<Harness />);
    const gif = new File(["GIF89a"], "a.gif", { type: "image/gif" });
    fireEvent.change(screen.getByLabelText("Logo: zgjidh skedarin"), { target: { files: [gif] } });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
