/* The restaurant the current screen belongs to.
 *
 * Every restaurant screen lives under /:slug/… . <TenantRoute> (App.tsx) records the slug here
 * so the API client can send it as X-Restaurant – the server rejects a staff request whose
 * token belongs to a different restaurant. */

import { useParams } from "react-router-dom";

/** Pre-tenancy URLs (/t/7, /kitchen, …) redirect into this restaurant. */
export const LEGACY_SLUG: string = import.meta.env.VITE_LEGACY_TENANT_SLUG ?? "peshku-i-pite";

let current: string | null = null;

export function setCurrentSlug(slug: string | null) {
  current = slug;
}

export function currentSlug(): string | null {
  return current;
}

export function useSlug(): string {
  const { slug } = useParams();
  return slug ?? LEGACY_SLUG;
}

/** "/peshku-i-pite/kitchen" for ("peshku-i-pite", "kitchen"). */
export const tenantPath = (slug: string, sub = "") => `/${slug}${sub ? `/${sub.replace(/^\//, "")}` : ""}`;
