/* Centralised HTTP client for the REST API.
 *
 * Staff calls send the stored access token and transparently refresh it once
 * on a 401 (access tokens only live 15 minutes – the KDS runs all evening).
 */

import { currentSlug } from "./tenant";

const BASE = "/api";

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
    /** Structured detail some endpoints send, e.g. {code: "slug_taken", suggestion: "…"} */
    public data: Record<string, unknown> | null = null,
  ) {
    super(detail || `HTTP ${status}`);
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let detail = res.statusText;
  let data: Record<string, unknown> | null = null;
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") detail = body.detail;
    else if (Array.isArray(body?.detail)) detail = body.detail.map((d: { msg?: string }) => d.msg).join(", ");
    else if (body?.detail && typeof body.detail === "object") {
      data = body.detail;
      detail = String(body.detail.code ?? res.statusText);
    }
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, detail, data);
}

let refreshing: Promise<boolean> | null = null;

async function refreshToken(): Promise<boolean> {
  const refresh = localStorage.getItem("refresh_token");
  if (!refresh) return false;
  refreshing ??= fetch(`${BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refresh }),
  })
    .then(async (res) => {
      if (!res.ok) return false;
      const body = await res.json();
      localStorage.setItem("token", body.access_token);
      localStorage.setItem("refresh_token", body.refresh_token);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/* ---------------------------------------------------------------- branch switcher */

const branchKey = (slug: string) => `tablio.branch.${slug}`;

/** Branch the owner/manager picked for this restaurant's screens; null = all branches. */
export function currentBranch(slug: string | null): string | null {
  return slug ? localStorage.getItem(branchKey(slug)) : null;
}

export function setCurrentBranch(slug: string, branchId: string | null) {
  if (branchId) localStorage.setItem(branchKey(slug), branchId);
  else localStorage.removeItem(branchKey(slug));
}

/** The response of a successful call (auth, restaurant and branch headers added; one refresh on 401). */
async function fetchOk(path: string, init?: RequestInit, retry = true): Promise<Response> {
  const token = localStorage.getItem("token");
  const slug = currentSlug();
  const branch = token ? currentBranch(slug) : null;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      // File uploads (FormData) set their own multipart boundary
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      // The server refuses a token from another restaurant than the screen's
      ...(token && slug ? { "X-Restaurant": slug } : {}),
      ...(branch ? { "X-Branch": branch } : {}),
      ...init?.headers,
    },
  });
  if (res.status === 403 && branch && retry) {
    const err = await parseError(res);
    if (err.detail !== "Not your branch") throw err;
    // The picked branch is no longer ours (or gone): fall back to all of ours
    setCurrentBranch(slug!, null);
    return fetchOk(path, init, false);
  }
  if (res.status === 401 && inSupport()) {
    // Support access ended or expired: back to the platform console
    window.location.assign(leaveSupport());
    throw await parseError(res);
  }
  if (res.status === 403 && slug && token) {
    const err = await parseError(res);
    if (err.detail === "restaurant_suspended") window.location.assign(`/${slug}/suspended`);
    throw err;
  }
  if (res.status === 401 && retry && token && (await refreshToken())) {
    return fetchOk(path, init, false);
  }
  if (res.status === 401 && token && isDeviceToken(token) && slug) {
    // A kitchen display that was unpaired: show the pairing screen
    logout();
    window.location.assign(`/${slug}/pair`);
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function request<T>(path: string, init?: RequestInit, retry = true): Promise<T> {
  const res = await fetchOk(path, init, retry);
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  get: <T>(path: string, headers?: HeadersInit) => request<T>(path, { headers }),
  post: <T>(path: string, body: unknown, headers?: HeadersInit) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body), headers }),
  put: <T>(path: string, body: unknown, headers?: HeadersInit) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body), headers }),
  patch: <T>(path: string, body: unknown, headers?: HeadersInit) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body), headers }),
  del: <T>(path: string, headers?: HeadersInit) => request<T>(path, { method: "DELETE", headers }),
  /** Send a file as multipart/form-data (field "file") */
  upload: <T>(path: string, file: Blob, filename = "upload") => {
    const form = new FormData();
    form.append("file", file, filename);
    return request<T>(path, { method: "POST", body: form });
  },
  /** A file (CSV, PDF, SVG) behind staff auth */
  blob: (path: string) => fetchOk(path).then((r) => r.blob()),
};

/* ---------------------------------------------------------------- staff auth */

function isDeviceToken(token: string): boolean {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).type === "device";
  } catch {
    return false;
  }
}

export interface StaffUser {
  id: string;
  email: string;
  role: "owner" | "manager" | "waiter" | "kitchen";
  permissions: string[];
  is_device: boolean;
}

/** Store a token pair (sign-in, invite accepted) or a paired kitchen display's device token. */
export function storeTokens(access: string, refresh?: string) {
  localStorage.setItem("token", access);
  if (refresh) localStorage.setItem("refresh_token", refresh);
  else localStorage.removeItem("refresh_token");
}

export interface LoginResult {
  role: string;
  restaurant_slug: string;
}

/** Sign in; `restaurant` picks which restaurant when the person works at several. */
export async function login(email: string, password: string, restaurant?: string): Promise<LoginResult> {
  const body = await request<{ access_token: string; refresh_token: string } & LoginResult>(
    "/auth/login",
    { method: "POST", body: JSON.stringify({ email, password, ...(restaurant ? { restaurant } : {}) }) },
    false,
  );
  storeTokens(body.access_token, body.refresh_token);
  return { role: body.role, restaurant_slug: body.restaurant_slug };
}

export function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("refresh_token");
  localStorage.removeItem(SUPPORT_KEY);
}

/* ---------------------------------------------------------------- Tablio support access */

const SUPPORT_KEY = "tablio.support";

interface SupportStash {
  token: string;
  refresh: string | null;
  back: string;
}

/** A super-admin opens a restaurant on support access: keep their own sign-in to come back to. */
export function enterSupport(accessToken: string, back: string) {
  const stash: SupportStash = { token: localStorage.getItem("token") ?? "", refresh: localStorage.getItem("refresh_token"), back };
  localStorage.setItem(SUPPORT_KEY, JSON.stringify(stash));
  storeTokens(accessToken); // no refresh token: the access ends when it expires
}

export function inSupport(): boolean {
  return !!localStorage.getItem(SUPPORT_KEY);
}

/** Back to the platform sign-in; returns where to go (the restaurant's page in the console). */
export function leaveSupport(): string {
  const raw = localStorage.getItem(SUPPORT_KEY);
  localStorage.removeItem(SUPPORT_KEY);
  if (!raw) return "/admin";
  const stash = JSON.parse(raw) as SupportStash;
  storeTokens(stash.token, stash.refresh ?? undefined);
  return stash.back || "/admin";
}

/** Store the tokens of a new sign-up (the owner of the restaurant just created). */
export function storeSignup(body: { access_token: string; refresh_token: string }) {
  localStorage.removeItem(SUPPORT_KEY);
  storeTokens(body.access_token, body.refresh_token);
}

export function isLoggedIn() {
  return !!localStorage.getItem("token");
}
