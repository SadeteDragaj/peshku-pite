/* The restaurant's accent colour for the guest app, as CSS variables.
 *
 * Only the accent is themeable (buttons, selected options, progress). Text on it is black or
 * white, whichever contrasts more. Status colours stay platform-fixed. Fonts, cover images
 * and contrast rules for owners come with tenant theming (Phase 6). */

import type { CSSProperties } from "react";
import type { Branding, Lang, Localized } from "./types";

export const DEFAULT_ACCENT = "#C8F135"; // Tablio lime
const INK = "#16181A";
const WHITE = "#FFFFFF";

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

export function themeVars(branding?: Branding | null): CSSProperties {
  const accent = accentOf(branding);
  return {
    "--g-accent": accent,
    "--g-accent-ink": textOn(accent),
    "--g-accent-tint": tint(accent),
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
