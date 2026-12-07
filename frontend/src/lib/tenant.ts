/* The restaurant the current screen belongs to.
 *
 * Every restaurant screen lives under /:slug/… . <TenantRoute> (App.tsx) records the slug here
 * so the API client can send it as X-Tenant – the server rejects a staff request whose token
 * belongs to a different tenant. No slug is written into the app: pre-tenancy URLs (/t/7,
 * /kitchen…) ask the server which tenant they belong to (see LegacyRedirect). */

import { useParams } from "react-router-dom";

let current: string | null = null;

export function setCurrentSlug(slug: string | null) {
  current = slug;
}

export function currentSlug(): string | null {
  return current;
}

export function useSlug(): string {
  const { slug } = useParams();
  return slug ?? current ?? "";
}

/** "/kafe-terra/kitchen" for ("kafe-terra", "kitchen"). */
export const tenantPath = (slug: string, sub = "") => `/${slug}${sub ? `/${sub.replace(/^\//, "")}` : ""}`;

const LEGACY_KEY = "tablio.legacySlug";

/** The tenant pre-tenancy URLs belong to, once the server has told us (kept for offline reloads). */
export function legacySlug(): string | null {
  try {
    return localStorage.getItem(LEGACY_KEY);
  } catch {
    return null;
  }
}

export function rememberLegacySlug(slug: string) {
  try {
    localStorage.setItem(LEGACY_KEY, slug);
  } catch {
    /* private mode: asked again next time */
  }
}
