/* Heading fonts a restaurant may pick (mirror of backend app/services/theme.py FONTS).
 * Self-hosted from @fontsource (OFL), so tablets never call a font CDN; only the chosen font
 * is downloaded – each one is its own chunk. Body text is Manrope unless the restaurant's guest
 * style picks another (BODY_FONTS); the small capital labels may use a mono font (LABEL_FONTS). */

export const FONTS = [
  { key: "outfit", name: "Outfit", family: "'Outfit Variable', 'Outfit', system-ui, sans-serif" },
  { key: "sora", name: "Sora", family: "'Sora Variable', 'Sora', system-ui, sans-serif" },
  { key: "inter", name: "Inter", family: "'Inter Variable', 'Inter', system-ui, sans-serif" },
  { key: "fraunces", name: "Fraunces", family: "'Fraunces Variable', 'Fraunces', Georgia, serif" },
  { key: "lora", name: "Lora", family: "'Lora Variable', 'Lora', Georgia, serif" },
  { key: "dm-serif-display", name: "DM Serif Display", family: "'DM Serif Display', Georgia, serif" },
  { key: "newsreader", name: "Newsreader", family: "'Newsreader Variable', 'Newsreader', Georgia, serif" },
  { key: "cormorant-garamond", name: "Cormorant Garamond", family: "'Cormorant Garamond Variable', 'Cormorant Garamond', Georgia, serif" },
] as const;

export type FontKey = (typeof FONTS)[number]["key"];
export const DEFAULT_FONT: FontKey = "fraunces";

const LOADERS: Record<FontKey, () => Promise<unknown>> = {
  outfit: () => import("@fontsource-variable/outfit"),
  sora: () => import("@fontsource-variable/sora"),
  inter: () => import("@fontsource-variable/inter"),
  fraunces: () => import("@fontsource-variable/fraunces"),
  lora: () => import("@fontsource-variable/lora"),
  "dm-serif-display": () => import("@fontsource/dm-serif-display/400.css"),
  newsreader: () =>
    Promise.all([import("@fontsource-variable/newsreader"), import("@fontsource-variable/newsreader/wght-italic.css")]),
  "cormorant-garamond": () => import("@fontsource-variable/cormorant-garamond"),
};

const loaded = new Set<string>();

export const fontOf = (key: string | undefined | null) => FONTS.find((f) => f.key === key) ?? FONTS.find((f) => f.key === DEFAULT_FONT)!;

/** Make sure the font's files are on the page (once). Unknown keys load nothing. */
export function loadFont(key: string | undefined | null): void {
  const f = fontOf(key);
  if (loaded.has(f.key)) return;
  loaded.add(f.key);
  void LOADERS[f.key]().catch(() => loaded.delete(f.key));
}

/** Guest body text (mirror of backend theme.BODY_FONTS). Manrope is always on the page. */
export const BODY_FONTS = [
  { key: "manrope", name: "Manrope", family: "'Manrope Variable', 'Manrope', system-ui, sans-serif" },
  { key: "instrument-sans", name: "Instrument Sans", family: "'Instrument Sans Variable', 'Instrument Sans', system-ui, sans-serif" },
  { key: "inter", name: "Inter", family: "'Inter Variable', 'Inter', system-ui, sans-serif" },
] as const;

/** The small capital labels (mirror of backend theme.LABEL_FONTS); "body" = the body font. */
export const LABEL_FONTS = [
  { key: "body", name: "Same as body text", family: "" },
  { key: "dm-mono", name: "DM Mono", family: "'DM Mono', ui-monospace, monospace" },
] as const;

const EXTRA_LOADERS: Record<string, () => Promise<unknown>> = {
  "instrument-sans": () => import("@fontsource-variable/instrument-sans"),
  inter: () => import("@fontsource-variable/inter"),
  "dm-mono": () => Promise.all([import("@fontsource/dm-mono/400.css"), import("@fontsource/dm-mono/500.css")]),
};

export const bodyFontOf = (key: string | undefined | null) => BODY_FONTS.find((f) => f.key === key) ?? BODY_FONTS[0];
export const labelFontOf = (key: string | undefined | null) => LABEL_FONTS.find((f) => f.key === key) ?? LABEL_FONTS[0];

/** Load a body or label font's files (once); Manrope, "body" and unknown keys load nothing. */
export function loadExtraFont(key: string | undefined | null): void {
  if (!key || !EXTRA_LOADERS[key] || loaded.has(`x:${key}`)) return;
  loaded.add(`x:${key}`);
  void EXTRA_LOADERS[key]().catch(() => loaded.delete(`x:${key}`));
}
