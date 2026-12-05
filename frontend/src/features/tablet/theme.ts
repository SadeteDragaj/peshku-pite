/* The restaurant's theme for the guest app, as CSS variables: accent (buttons, selected options,
 * progress), the text on it (ink or white, whichever contrasts more – the server refuses accents
 * where neither reaches WCAG AA 4.5:1), a light tint, and the heading font.
 * Status colours stay platform-fixed. The server sends the theme ready-made (GuestRestaurant.theme);
 * the same rules run here for the owner's live preview. */

import type { CSSProperties } from "react";
import { fontOf } from "./fonts";
import type { Branding, GuestTheme, Lang, Localized } from "./types";

export const DEFAULT_ACCENT = "#C8F135"; // Tablio lime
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
  if (!c) return "#F1FBD4";
  const mix = c.map((v) => Math.round(255 - (255 - v) * amount));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function accentOf(branding?: Branding | null): string {
  const accent = branding?.accent;
  return accent && rgb(accent) ? `#${rgb(accent)!.map((v) => v.toString(16).padStart(2, "0")).join("")}` : DEFAULT_ACCENT;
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

export function themeVars(branding?: Branding | null, server?: GuestTheme | null): CSSProperties {
  if (server?.accent) {
    return {
      "--g-accent": server.accent,
      "--g-accent-ink": server.accent_ink,
      "--g-accent-tint": server.accent_tint,
      "--g-font-display": server.font_family || fontOf(server.font).family,
    } as CSSProperties;
  }
  const accent = accentOf(branding);
  return {
    "--g-accent": accent,
    "--g-accent-ink": textOn(accent),
    "--g-accent-tint": tint(accent),
    "--g-font-display": fontOf(branding?.font).family,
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
