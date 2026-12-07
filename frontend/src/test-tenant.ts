/* A tenant configuration for tests (the shape GET /api/tenant/config returns). */

import { DEFAULT_FEATURES, DEFAULT_SETTINGS, type TenantConfig } from "./lib/tenantConfig";

export function tenantConfig(over: Partial<TenantConfig> & { guest?: Partial<TenantConfig["settings"]["guest"]> } = {}): TenantConfig {
  const { guest, ...rest } = over;
  return {
    slug: "te-ura",
    name: "Te Ura",
    logo_url: "",
    favicon_url: "",
    cover_image_url: "",
    primary_color: "#1F3A8A",
    secondary_color: "#5F6368",
    accent_color: "#C8F135",
    accent_ink: "#16181A",
    font_family: "outfit",
    font_stack: "'Outfit Variable', 'Outfit', system-ui, sans-serif",
    default_language: "sq",
    currency: "EUR",
    time_zone: "Europe/Tirane",
    features: { ...DEFAULT_FEATURES },
    ...rest,
    settings: {
      ...DEFAULT_SETTINGS,
      ...rest.settings,
      guest: { ...DEFAULT_SETTINGS.guest, ...rest.settings?.guest, ...guest },
    },
  };
}
