/* Heading fonts a restaurant may pick (mirror of backend app/services/theme.py FONTS).
 * Self-hosted from @fontsource (OFL), so tablets never call a font CDN; only the chosen font
 * is downloaded – each one is its own chunk. Body text stays the platform font (Manrope). */

export const FONTS = [
  { key: "outfit", name: "Outfit", family: "'Outfit Variable', 'Outfit', system-ui, sans-serif" },
  { key: "sora", name: "Sora", family: "'Sora Variable', 'Sora', system-ui, sans-serif" },
  { key: "inter", name: "Inter", family: "'Inter Variable', 'Inter', system-ui, sans-serif" },
  { key: "fraunces", name: "Fraunces", family: "'Fraunces Variable', 'Fraunces', Georgia, serif" },
  { key: "lora", name: "Lora", family: "'Lora Variable', 'Lora', Georgia, serif" },
  { key: "dm-serif-display", name: "DM Serif Display", family: "'DM Serif Display', Georgia, serif" },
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
