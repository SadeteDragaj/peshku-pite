/* The sales demo: what the demo is (GET /api/demo), one-click sign-in per role, and the 19-step
 * tour that follows one order of table 7 from the guest's tablet to the owner's reports. */

import { api, storeTokens } from "../../lib/api";

export type DemoRole = "guest" | "kitchen" | "waiter" | "manager" | "owner";

export interface DemoInfo {
  slug: string;
  name: string;
  roles: { role: Exclude<DemoRole, "guest">; label: string; full_name: string }[];
  guest_path: string; // /tablio-demo/t/7?key=…
  reset_at: string | null;
}

export interface Step {
  role: DemoRole;
  label: string; // what the "next" button calls it
  /** Path inside the demo restaurant, or "guest" for the table-7 link (it links the tablet) */
  path: string;
}

export const ROLE_TABS: { role: DemoRole; label: string }[] = [
  { role: "guest", label: "Mysafiri" },
  { role: "kitchen", label: "Kuzhina" },
  { role: "waiter", label: "Kamarieri" },
  { role: "manager", label: "Menaxheri" },
  { role: "owner", label: "Pronari" },
];

export const STEPS: Step[] = [
  { role: "guest", label: "Mirëseardhja", path: "guest" },
  { role: "guest", label: "Menyja", path: "t/7/menu" },
  { role: "guest", label: "Pjata", path: "t/7/menu" },
  { role: "guest", label: "Shporta", path: "t/7/review" },
  { role: "guest", label: "Ndjekja", path: "t/7/status" },
  { role: "kitchen", label: "Kuzhina", path: "kitchen" },
  { role: "kitchen", label: "Në përgatitje", path: "kitchen" },
  { role: "kitchen", label: "Gati", path: "kitchen" },
  { role: "waiter", label: "Kamarieri", path: "waiter" },
  { role: "waiter", label: "E servirur", path: "waiter" },
  { role: "guest", label: "Thirr kamarierin", path: "t/7/status" },
  { role: "guest", label: "Llogaria", path: "t/7/bill" },
  { role: "waiter", label: "Mbyll tavolinën", path: "waiter" },
  { role: "manager", label: "Salla live", path: "admin/live" },
  { role: "owner", label: "Menyja", path: "admin/menu" },
  { role: "owner", label: "Tavolinat & QR", path: "admin/tables" },
  { role: "owner", label: "Pamja e markës", path: "admin/branding" },
  { role: "owner", label: "Raportet", path: "admin/reports" },
  { role: "owner", label: "Bëje tëndin", path: "admin/make-it-yours" },
];

const STEP_KEY = "tablio.demo.step";
const ROLE_KEY = "tablio.demo.role";

let infoCache: Promise<DemoInfo | null> | null = null;

/** The demo, or null when this installation has none (cached for the page's life). */
export function demoInfo(): Promise<DemoInfo | null> {
  if (!infoCache) {
    infoCache = api.get<DemoInfo>("/demo").catch(() => null);
  }
  return infoCache;
}

export function resetDemoCache() {
  infoCache = null;
}

export const savedStep = (): number => {
  const n = Number(sessionStorage.getItem(STEP_KEY));
  return Number.isInteger(n) && n >= 0 && n < STEPS.length ? n : 0;
};
export const saveStep = (i: number) => sessionStorage.setItem(STEP_KEY, String(i));

/** Signs in as the demo's staff member for that role (once per role switch). */
export async function signInAs(role: DemoRole): Promise<void> {
  if (role === "guest" || sessionStorage.getItem(ROLE_KEY) === role) return;
  const t = await api.post<{ access_token: string; refresh_token: string }>("/demo/login", { role });
  storeTokens(t.access_token, t.refresh_token);
  sessionStorage.setItem(ROLE_KEY, role);
}

export function forgetDemoRole() {
  sessionStorage.removeItem(ROLE_KEY);
}

/** Where a step lives, as a URL. */
export const stepUrl = (info: DemoInfo, step: Step) => (step.path === "guest" ? info.guest_path : `/${info.slug}/${step.path}`);

export const firstStepOf = (role: DemoRole) => STEPS.findIndex((s) => s.role === role);
