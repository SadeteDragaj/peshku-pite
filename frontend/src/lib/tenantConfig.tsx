/* The tenant's configuration (GET /api/tenant/config), loaded once per page into a React
 * context. <TenantProvider> applies it to the page:
 *
 *   --color-primary, --color-secondary, --color-accent, --color-accent-ink, --font-family
 *   (plus the guest app's --g-accent / --g-accent-ink / --g-accent-tint / --g-font-display),
 *   the page title and the favicon.
 *
 * Screens read it with useTenant(): `const { config, features, settings } = useTenant()`;
 * `features.ratings === false` hides the rating UI, and so on. Nothing about a restaurant –
 * name, colours, logo – is written into the frontend; it all comes from here.
 *
 * The last good configuration is kept in localStorage per tenant, so a table tablet that
 * reloads while the Wi-Fi is down still looks like its restaurant (and keeps its queued orders).
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, api } from "./api";
import { bodyFontOf, labelFontOf, loadExtraFont, loadFont } from "../features/tablet/fonts";
import { guestStyleCss, textOn, type GuestStyle } from "../features/tablet/theme";

export type Lang = "sq" | "en";
export type Localized = Partial<Record<Lang, string>>;

/** Mirror of backend app/core/tenant_config.Features – every switch a tenant has. */
export interface Features {
  call_waiter: boolean;
  request_bill: boolean;
  ratings: boolean;
  allergens: boolean;
  english_menu: boolean;
  tablet_pairing: boolean;
  analytics: boolean;
  inventory: boolean;
}

export type FeatureName = keyof Features;

export const DEFAULT_FEATURES: Features = {
  call_waiter: true,
  request_bill: true,
  ratings: true,
  allergens: true,
  english_menu: true,
  tablet_pairing: true,
  analytics: true,
  inventory: false,
};

export interface Station {
  code: string;
  name: string;
}

export interface GuestTexts {
  tagline: string;
  address: string;
  instagram: string;
  intro: Localized;
  about: Localized;
  hours: Localized;
  highlights: Localized;
}

/** Mirror of backend TenantSettings (the public part). */
export interface TenantSettings {
  /** A hotel's tables are rooms and its guests get features/hotel (older cached configs: none) */
  venue?: "restaurant" | "hotel";
  ordering_paused: boolean;
  kitchen_warn_min: number;
  kitchen_late_min: number;
  ticket_target_min: number;
  stations: Station[];
  guest: GuestTexts;
  palette: Record<string, string>;
  /** The guest app's style (optional in older cached configs) */
  style?: GuestStyle;
}

export interface TenantConfig {
  slug: string;
  name: string;
  logo_url: string;
  favicon_url: string;
  cover_image_url: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  /** Text colour that reads on the accent (ink or white) – computed by the server */
  accent_ink: string;
  /** Font key (tablet/fonts.ts) and the CSS font-family value */
  font_family: string;
  font_stack: string;
  default_language: string;
  currency: string;
  time_zone: string;
  features: Features;
  settings: TenantSettings;
}

/** loading → ready; "missing": no such tenant (or a page outside any tenant); "inactive": switched
 * off; "offline": not reachable and nothing remembered (retried every few seconds). */
export type TenantStatus = "loading" | "ready" | "missing" | "inactive" | "offline";

export const DEFAULT_SETTINGS: TenantSettings = {
  ordering_paused: false,
  kitchen_warn_min: 8,
  kitchen_late_min: 15,
  ticket_target_min: 15,
  stations: [
    { code: "kitchen", name: "Kuzhina" },
    { code: "bar", name: "Bari" },
  ],
  guest: { tagline: "", address: "", instagram: "", intro: {}, about: {}, hours: {}, highlights: {} },
  palette: {},
};

export interface TenantState {
  slug: string | null;
  config: TenantConfig | null;
  status: TenantStatus;
  /** Every switch, defaults until the configuration has loaded. */
  features: Features;
  settings: TenantSettings;
  /** Fetch the configuration again (the owner changed it). */
  reload: () => Promise<void>;
  /** Show a configuration the page already has (e.g. a reply that carries it) without a fetch. */
  apply: (config: TenantConfig) => void;
}

const NO_TENANT: TenantState = {
  slug: null,
  config: null,
  status: "missing",
  features: DEFAULT_FEATURES,
  settings: DEFAULT_SETTINGS,
  reload: async () => {},
  apply: () => {},
};

const TenantContext = createContext<TenantState>(NO_TENANT);

/** The current tenant's configuration, features and settings. */
export function useTenant(): TenantState {
  return useContext(TenantContext);
}

/** Whether feature *name* is on for this tenant (on by default while loading, except inventory). */
export function useFeature(name: FeatureName): boolean {
  return useTenant().features[name];
}

const storageKey = (slug: string) => `tablio.config.${slug}`;
const RETRY_MS = 5000;

function remembered(slug: string | null): TenantConfig | null {
  if (!slug) return null;
  try {
    const raw = localStorage.getItem(storageKey(slug));
    return raw ? (JSON.parse(raw) as TenantConfig) : null;
  } catch {
    return null;
  }
}

function remember(config: TenantConfig) {
  try {
    localStorage.setItem(storageKey(config.slug), JSON.stringify(config));
  } catch {
    /* storage full or blocked: the page still works */
  }
}

/** Platform look for pages outside any tenant (sign-in, platform console): stone and olive. */
const PLATFORM = { primary: "#3F4A3A", secondary: "#6B665D", accent: "#3F4A3A", accentInk: "#FFFFFF", title: "Tablio" };
const PLATFORM_FONT = "'Fraunces Variable', 'Fraunces', Georgia, serif";

function tint(hex: string, amount = 0.2): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#DFE3D6";
  const n = parseInt(m[1], 16);
  const mix = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(255 - (255 - v) * amount));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** The restaurant's guest style as a <style> element scoped to the guest screens (`.kiosk`). */
export function applyGuestStyle(style: GuestStyle | null | undefined) {
  const body = style?.body_font && style.body_font !== "manrope" ? bodyFontOf(style.body_font) : null;
  const label = style?.label_font && style.label_font !== "body" ? labelFontOf(style.label_font) : null;
  if (body) loadExtraFont(body.key);
  if (label) loadExtraFont(label.key);
  const css = guestStyleCss(style, body?.family ?? "", label?.family ?? "");
  let el = document.getElementById("tenant-guest-style");
  if (!css) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("style");
    el.id = "tenant-guest-style";
    document.head.appendChild(el);
  }
  el.textContent = css;
}

/** Put the tenant's colours, font, title and favicon on the page. */
export function applyToDocument(config: TenantConfig | null) {
  const root = document.documentElement.style;
  const accent = config?.accent_color ?? PLATFORM.accent;
  const font = config?.font_stack || PLATFORM_FONT;
  const vars: Record<string, string> = {
    "--color-primary": config?.primary_color ?? PLATFORM.primary,
    // Text on the primary colour (the guest app's main buttons): ink or white, whichever reads
    "--color-primary-ink": textOn(config?.primary_color ?? PLATFORM.primary),
    "--color-secondary": config?.secondary_color ?? PLATFORM.secondary,
    "--color-accent": accent,
    "--color-accent-ink": config?.accent_ink ?? PLATFORM.accentInk,
    "--font-family": font,
    // The guest app's names for the same values
    "--g-accent": accent,
    "--g-accent-ink": config?.accent_ink ?? PLATFORM.accentInk,
    "--g-accent-tint": tint(accent),
    "--g-font-display": font,
  };
  for (const [name, value] of Object.entries(vars)) root.setProperty(name, value);
  if (config) loadFont(config.font_family);
  applyGuestStyle(config?.settings?.style);
  document.title = config?.name || PLATFORM.title;
  if (config?.default_language) document.documentElement.lang = config.default_language;

  let icon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  const href = config?.favicon_url || config?.logo_url || "";
  if (href) {
    if (!icon) {
      icon = document.createElement("link");
      icon.rel = "icon";
      document.head.appendChild(icon);
    }
    icon.href = href;
  } else {
    icon?.remove();
  }
}

/** Loads /api/tenant/config once for *slug* (or, without a slug, for the host's subdomain). */
export function TenantProvider({ slug, children }: { slug: string | null; children: ReactNode }) {
  const [config, setConfig] = useState<TenantConfig | null>(() => remembered(slug));
  const [status, setStatus] = useState<TenantStatus>(() => (remembered(slug) ? "ready" : "loading"));
  const retry = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    window.clearTimeout(retry.current);
    try {
      const query = slug ? `?slug=${encodeURIComponent(slug)}` : "";
      const fresh = await api.get<TenantConfig>(`/tenant/config${query}`);
      remember(fresh);
      setConfig(fresh);
      setStatus("ready");
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && e.detail === "tenant_inactive") {
        setStatus("inactive");
      } else if (e instanceof ApiError && e.status === 404) {
        setConfig(null);
        setStatus("missing");
      } else {
        // Network down or server restarting: keep what we have and try again
        setStatus((s) => (s === "ready" ? s : "offline"));
        retry.current = window.setTimeout(() => void load(), RETRY_MS);
      }
    }
  }, [slug]);

  useEffect(() => {
    const known = remembered(slug);
    setConfig(known);
    setStatus(known ? "ready" : "loading");
    void load();
    return () => window.clearTimeout(retry.current);
  }, [slug, load]);

  useEffect(() => applyToDocument(status === "inactive" ? null : config), [config, status]);

  const apply = useCallback((next: TenantConfig) => {
    remember(next);
    setConfig(next);
    setStatus("ready");
  }, []);

  const value = useMemo<TenantState>(
    () => ({
      slug,
      config,
      status,
      features: { ...DEFAULT_FEATURES, ...config?.features },
      settings: { ...DEFAULT_SETTINGS, ...config?.settings },
      reload: load,
      apply,
    }),
    [slug, config, status, load, apply],
  );
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

/** Test helper / storybook: a fixed configuration, no fetch. */
export function StaticTenant({ config, children }: { config: TenantConfig | null; children: ReactNode }) {
  const value = useMemo<TenantState>(
    () => ({
      ...NO_TENANT,
      slug: config?.slug ?? null,
      config,
      status: config ? "ready" : "missing",
      features: { ...DEFAULT_FEATURES, ...config?.features },
      settings: { ...DEFAULT_SETTINGS, ...config?.settings },
    }),
    [config],
  );
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}
