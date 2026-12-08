/* Colour rules for the restaurant's accent: the text on it (ink or white, whichever contrasts
 * more – the server refuses accents where neither reaches WCAG AA 4.5:1) and a light tint.
 * Status colours stay platform-fixed. The page gets the tenant's colours as CSS variables from
 * TenantProvider (lib/tenantConfig); themeVars here is for the owner's live preview. */

import type { CSSProperties } from "react";
import { fontOf } from "./fonts";
import type { Lang, Localized } from "./types";

export const DEFAULT_ACCENT = "#3F4A3A"; // Tablio olive
export const INK = "#16181A";
export const WHITE = "#FFFFFF";
/** WCAG AA for normal-size text */
export const AA = 4.5;

function rgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: string, b: string): number {
  const la = luminance(rgb(a) ?? [0, 0, 0]);
  const lb = luminance(rgb(b) ?? [0, 0, 0]);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Text colour for a button filled with *accent*. */
export function textOn(accent: string): string {
  return contrast(accent, INK) >= contrast(accent, WHITE) ? INK : WHITE;
}

function tint(hex: string, amount = 0.2): string {
  const c = rgb(hex);
  if (!c) return "#DFE3D6";
  const mix = c.map((v) => Math.round(255 - (255 - v) * amount));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** "#1b4d8c" → "#1B4D8C"; anything that isn't #RRGGBB → the default accent. */
export function accentOf(accent?: string | null): string {
  const c = accent ? rgb(accent) : null;
  return c ? `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase() : DEFAULT_ACCENT;
}

/** Contrast of the button text the accent gets (ink or white). */
export const buttonContrast = (accent: string) => contrast(accent, textOn(accent));

function mix(hex: string, toward: string, amount: number): string {
  const a = rgb(hex) ?? [0, 0, 0];
  const b = rgb(toward) ?? [0, 0, 0];
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** Nearest darker (white text) and lighter (ink text) shades that pass AA – same as the server. */
export function passingShades(accent: string): string[] {
  const out: string[] = [];
  for (const [toward, text] of [["#000000", WHITE], [WHITE, INK]] as const) {
    for (let step = 1; step <= 40; step++) {
      const shade = mix(accent, toward, step / 40);
      if (contrast(shade, text) >= AA) {
        out.push(shade);
        break;
      }
    }
  }
  return out;
}

/** The guest app's CSS variables for an accent and a font (the branding page's preview). */
export function themeVars(accent?: string | null, font?: string | null): CSSProperties {
  const a = accentOf(accent);
  return {
    "--g-accent": a,
    "--g-accent-ink": textOn(a),
    "--g-accent-tint": tint(a),
    "--g-font-display": fontOf(font).family,
  } as CSSProperties;
}

/** A restaurant text in the guest's language, falling back to the other one. */
export function localized(value: Localized | string | undefined, lang: Lang): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value[lang] || value.sq || value.en || "";
}

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

/* ------------------------------------------------------------------------------------------
 * The guest app's style (settings.style, mirror of backend GuestStyle): background and text
 * colour, corners, shadows, body / label font, heading weight. Applied only inside `.kiosk`
 * (every guest screen), never to staff screens.
 * ---------------------------------------------------------------------------------------- */

export type Corners = "rounded" | "soft" | "square";
export type HeadingWeight = "" | "light" | "regular" | "medium" | "bold";

export interface GuestStyle {
  background: string;
  text: string;
  corners: Corners;
  shadows: boolean;
  body_font: string;
  label_font: string;
  heading_weight: HeadingWeight;
}

export const DEFAULT_STYLE: GuestStyle = {
  background: "",
  text: "",
  corners: "rounded",
  shadows: true,
  body_font: "manrope",
  label_font: "body",
  heading_weight: "",
};

/** Corner radii per style: cards, sheets, large / medium / small boxes, pills and buttons. */
export const RADII: Record<Corners, Record<"card" | "sheet" | "lg" | "md" | "sm" | "pill", string>> = {
  rounded: { card: "24px", sheet: "32px", lg: "26px", md: "20px", sm: "16px", pill: "9999px" },
  soft: { card: "12px", sheet: "16px", lg: "12px", md: "10px", sm: "8px", pill: "12px" },
  square: { card: "0px", sheet: "0px", lg: "0px", md: "0px", sm: "0px", pill: "2px" },
};

const WEIGHTS: Record<Exclude<HeadingWeight, "">, number> = { light: 300, regular: 400, medium: 500, bold: 650 };

const channels = (hex: string) => (rgb(hex) ?? [0, 0, 0]).join(" ");

/** The furthest step from *text* toward *bg* that still reaches *ratio* on every background given. */
function readable(text: string, bg: string, on: string[], ratio: number, most: number): string {
  let best = text;
  for (let a = 0.02; a <= most + 1e-9; a += 0.02) {
    const c = mix(text, bg, a);
    if (on.every((b) => contrast(c, b) >= ratio)) best = c;
    else break;
  }
  return best;
}

/** Card, chip, lines and muted / faint text derived from a background and a text colour. Muted
 * text keeps WCAG AA (4.5:1) on the background and on cards; faint keeps 3:1. */
export function surfaces(background: string, text: string): Record<string, string> {
  const bg = accentOf(background);
  const ink = accentOf(text);
  const light = luminance(rgb(bg)!) > 0.35;
  const card = light ? mix(bg, WHITE, 0.45) : mix(bg, ink, 0.06);
  return {
    bg,
    card,
    chip: mix(bg, ink, 0.07),
    line: mix(bg, ink, 0.16),
    "line-strong": mix(bg, ink, 0.24),
    ink,
    muted: readable(ink, bg, [bg, card], AA, 0.5),
    faint: readable(ink, bg, [bg, card], 3, 0.65),
    shadow: ink,
  };
}

/** CSS for the restaurant's guest style, scoped to `.kiosk` (or *scope*, e.g. the console's
 * preview); "" when it is all Tablio's default. */
export function guestStyleCss(
  style: Partial<GuestStyle> | null | undefined,
  bodyFamily = "",
  labelFamily = "",
  scope = ":root .kiosk",
): string {
  const s = { ...DEFAULT_STYLE, ...(style ?? {}) };
  const vars: string[] = [];
  if (s.background && s.text) {
    for (const [name, value] of Object.entries(surfaces(s.background, s.text))) vars.push(`--t-${name}: ${channels(value)}`);
  }
  if (s.corners !== "rounded") {
    for (const [name, value] of Object.entries(RADII[s.corners] ?? RADII.rounded)) vars.push(`--g-r-${name}: ${value}`);
  }
  if (!s.shadows) {
    vars.push("--g-shadow-soft: 0 0 0 1px rgb(var(--t-line))");
    vars.push("--g-shadow-lift: 0 0 0 1px rgb(var(--t-line)), 0 24px 60px -30px rgb(var(--t-shadow) / .35)");
  }
  if (bodyFamily) vars.push(`font-family: ${bodyFamily}`);
  const rules = vars.length ? [`${scope} { ${vars.join("; ")}; }`] : [];
  if (s.heading_weight && WEIGHTS[s.heading_weight]) {
    rules.push(`${scope} .font-display { font-weight: ${WEIGHTS[s.heading_weight]} !important; }`);
  }
  if (labelFamily) {
    rules.push(`${scope} .label-caps { font-family: ${labelFamily}; font-weight: 500; letter-spacing: 0.14em; }`);
  }
  return rules.join("\n");
}
