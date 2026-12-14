/* Shared building blocks for the staff dashboards (kitchen, waiter, manager, owner):
 * Tablio look (white / charcoal / lime fill), fixed status colours, data loading with live
 * reloads, and the states every screen needs: loading, empty, offline, error, no access. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { ApiError, api } from "../../lib/api";
import type { ConnState } from "../../lib/realtime";
import { toMs } from "../../lib/time";
import { connectOrderSocket } from "./StaffShell";

/* ------------------------------------------------------------------ formatting */

/** "34,50 €" – how amounts read in Albanian. */
export const money = (n: number) =>
  `${n.toLocaleString("sq-AL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, ".")} €`;

export const hhmm = (iso: string | Date) =>
  (typeof iso === "string" ? new Date(toMs(iso)) : iso).toLocaleTimeString("sq-AL", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** "sot", "nesër" or "16.12" – the day of a scheduled delivery. */
export const dayLabel = (iso: string, now = new Date()) => {
  const d = new Date(toMs(iso));
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "sot" : days === 1 ? "nesër" : `${d.getDate()}.${d.getMonth() + 1}`;
};

/** Whole minutes from *iso* to now (never negative). */
export const minutesSince = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - toMs(iso)) / 60000));

/** Albanian day and month names: browsers often ship without "sq" and fall back to English. */
export const SQ_WEEKDAYS = ["e diel", "e hënë", "e martë", "e mërkurë", "e enjte", "e premte", "e shtunë"];
export const SQ_MONTHS = ["janar", "shkurt", "mars", "prill", "maj", "qershor", "korrik", "gusht", "shtator", "tetor", "nëntor", "dhjetor"];
/** "E martë, 8 dhjetor" */
export const sqDay = (d: Date) => {
  const w = SQ_WEEKDAYS[d.getDay()];
  return `${w[0].toUpperCase()}${w.slice(1)}, ${d.getDate()} ${SQ_MONTHS[d.getMonth()]}`;
};

export const shortId = (id: string) => `#${id.replace(/-/g, "").slice(-4).toUpperCase()}`;

export function initialsOf(name: string) {
  const parts = name.split(/[\s.]+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts[1]?.[0] ?? parts[0][1] ?? "")).toUpperCase();
}

/** Server messages staff can run into, in Albanian (anything else is shown as sent). */
const SQ: Record<string, string> = {
  "Can only serve orders that are ready": "Porosia s'është gati ende – prisni kuzhinën.",
  "Only a ready order can be picked up": "Vetëm një porosi gati mund të merret.",
  "Order already closed": "Kjo porosi është mbyllur tashmë.",
  "This order is already closed": "Kjo porosi është mbyllur tashmë.",
  "This request is already handled": "Këtë e ka marrë tashmë dikush tjetër.",
  "Pick another table": "Zgjidhni një tavolinë tjetër.",
  "Nothing to move: this table has no orders": "S'ka porosi për të lëvizur.",
  "Serve or void the open orders first": "Shërbejini (ose anulojini) porositë e hapura para se ta mbyllni.",
  "Table still has orders that are not served": "Tavolina ka ende porosi që s'janë shërbyer.",
  "Target user is not a waiter": "Ky person nuk është kamarier aktiv.",
  "Cannot split a voided order": "Një porosi e anuluar nuk ndahet.",
  "This item has been ordered – mark it unavailable instead": "Ky artikull është porositur – fshiheni (jo në dispozicion) në vend që ta fshini.",
  "Items in this category have been ordered – hide them instead": "Artikujt e kësaj kategorie janë porositur – fshihini në vend që ta fshini.",
  "Category name already exists": "Ekziston tashmë një kategori me këtë emër.",
  "This table has orders in its history – keep it": "Kjo tavolinë ka porosi në histori – nuk fshihet.",
  "Unpair this table's tablet first": "Shkëputni fillimisht tabletin e kësaj tavoline.",
  feature_off: "Kjo veçori është e çaktivizuar për restorantin tuaj.",
  room_occupied: "Dhoma është tashmë e zënë – e regjistroi dikush tjetër.",
  room_vacant: "Dhoma është e lirë tashmë – qëndrimi u mbyll.",
  room_has_open_bill: "Dhoma ka një llogari të hapur. Mbylleni atë para se të regjistroni mysafirin.",
  not_a_hotel: "Kjo është vetëm për hotele.",
  "Room not found": "Kjo dhomë nuk ekziston më.",
  "Not found": "Nuk u gjet – ndoshta u ndryshua nga dikush tjetër.",
};

export const errText = (e: unknown) =>
  e instanceof ApiError
    ? SQ[e.detail || e.message] ?? (e.detail || e.message)
    : e instanceof TypeError
      ? "Pa lidhje me serverin – provoni sërish."
      : "Diçka shkoi keq.";

/* ------------------------------------------------------------------ who am I */

export interface Me {
  id: string;
  email: string;
  full_name: string;
  role: "owner" | "manager" | "waiter" | "kitchen";
  restaurant: { id: string; slug: string; name: string };
  permissions: string[];
  is_device: boolean;
}

let meCache: Promise<Me> | null = null;
let meToken: string | null = null;

/** The signed-in staff member (one request per sign-in). */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!meCache || meToken !== token) {
      meToken = token;
      meCache = api.get<Me>("/auth/me");
      meCache.catch(() => (meCache = null));
    }
    let alive = true;
    meCache.then((m) => alive && setMe(m), () => {});
    return () => {
      alive = false;
    };
  }, []);
  return me;
}

export const can = (me: Me | null, perm: string) => !!me?.permissions.includes(perm);

/* ------------------------------------------------------------------ loading data */

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  /** 403 – this role may not see it */
  forbidden: boolean;
  loading: boolean;
  reload: () => Promise<void>;
}

/** GET *path* (null = wait) and keep the last good answer while reloading. */
export function useLoad<T>(path: string | null): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const current = useRef(path);
  current.current = path;

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const d = await api.get<T>(path);
      if (current.current === path) {
        setData(d);
        setError(null);
        setForbidden(false);
      }
    } catch (e) {
      if (current.current !== path) return;
      setForbidden(e instanceof ApiError && e.status === 403);
      setError(errText(e));
    } finally {
      if (current.current === path) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, forbidden, loading, reload };
}

/** Reload whenever a live event arrives (bursts are batched), and after a reconnect.
 *  Returns the connection state for the screen's badge. */
export function useLiveReload(reload: () => void, accept: (evt: { event?: string }) => boolean = () => true, onEvent?: (evt: any) => void) {
  const [conn, setConn] = useState<ConnState>("connecting");
  const latest = useRef({ reload, accept, onEvent });
  latest.current = { reload, accept, onEvent };
  useEffect(() => {
    let timer: number | undefined;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => latest.current.reload(), 250);
    };
    const close = connectOrderSocket(
      (evt) => {
        latest.current.onEvent?.(evt);
        if (latest.current.accept(evt)) soon();
      },
      setConn,
      soon,
    );
    // Safety net: clocks and timers move even when nothing happens
    const poll = window.setInterval(() => latest.current.reload(), 60_000);
    return () => {
      close();
      window.clearTimeout(timer);
      window.clearInterval(poll);
    };
  }, []);
  return conn;
}

/** Re-render every *ms* (timers on tickets and tables). */
export function useNow(ms = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

/* ------------------------------------------------------------------ toast */

interface ToastState {
  text: string | null;
  tone: "ok" | "error";
  show: (text: string, tone?: "ok" | "error") => void;
}
export const useStaffToast = create<ToastState>((set, get) => ({
  text: null,
  tone: "ok",
  show: (text, tone = "ok") => {
    set({ text, tone });
    window.setTimeout(() => get().text === text && set({ text: null }), 2600);
  },
}));
export const toast = (text: string, tone: "ok" | "error" = "ok") => useStaffToast.getState().show(text, tone);

export function StaffToast() {
  const { text, tone } = useStaffToast();
  if (!text) return null;
  return (
    <div
      role="status"
      className={`fixed bottom-6 left-1/2 z-[60] w-max max-w-[calc(100vw-32px)] -translate-x-1/2 animate-pip-in rounded-xl px-5 py-3.5 text-[15px] font-semibold shadow-xl ${
        tone === "error" ? "bg-status-alert text-tablio-on" : "bg-guest-ink text-tablio-on"
      }`}
    >
      {text}
    </div>
  );
}

/** Run an action; report failure as a toast. Returns whether it worked. */
export async function attempt(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
  try {
    await fn();
    if (ok) toast(ok);
    return true;
  } catch (e) {
    toast(errText(e), "error");
    return false;
  }
}

/* ------------------------------------------------------------------ files */

/** Download a file that needs the staff login (reports, QR sheets): fetch it, then save it. */
export async function download(path: string, filename: string) {
  const blob = await api.blob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* ------------------------------------------------------------------ image uploads */

export type ImageKind = "item";
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_IMAGE_MB = 10;

/** Upload an image for this restaurant; the server resizes it and returns its URL. */
export async function uploadImage(file: File, kind: ImageKind): Promise<{ url: string; small_url?: string | null }> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error("Zgjidhni një foto JPEG, PNG ose WebP.");
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`Fotoja është më e madhe se ${MAX_IMAGE_MB} MB.`);
  return api.upload(`/media/${kind}`, file, file.name);
}

/** Image picker: preview, "Ngarko" (upload), "Hiq" (remove), and an optional link field. */
export function ImageField({
  label,
  kind,
  value,
  onChange,
  hint,
  previewClass = "h-24 w-24",
}: {
  label: string;
  kind: ImageKind;
  value: string;
  onChange: (url: string) => void;
  hint?: string;
  previewClass?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await uploadImage(file, kind);
      onChange(res.url);
      toast("Fotoja u ngarkua");
    } catch (e) {
      toast(e instanceof Error && !(e instanceof ApiError) ? e.message : errText(e), "error");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold">{label}</span>
      <div className="flex items-center gap-3">
        <div className={`flex flex-none items-center justify-center overflow-hidden rounded-xl border border-guest-line bg-guest-bg ${previewClass}`}>
          {value ? <img src={value} alt="" className="h-full w-full object-cover" /> : <span className="text-xs text-guest-faint">Pa foto</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={`${btn.outline} h-10 text-sm`}>
            {busy ? "Po ngarkohet…" : value ? "Ndrysho" : "Ngarko foto"}
          </button>
          {value && (
            <button type="button" onClick={() => onChange("")} className={`${btn.ghost} h-10 text-sm`}>
              Hiq
            </button>
          )}
          <button type="button" onClick={() => setShowLink((v) => !v)} className={`${btn.ghost} h-10 text-sm`} aria-expanded={showLink}>
            Lidhje
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          aria-label={`${label}: zgjidh skedarin`}
          className="hidden"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </div>
      {showLink && (
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" aria-label={`${label}: lidhja`} className={input} />
      )}
      <span className="text-xs text-guest-muted">{hint ?? `JPEG, PNG ose WebP deri në ${MAX_IMAGE_MB} MB – e zvogëlojmë vetë.`}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ buttons & surfaces */

export const btn = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-tablio-olive px-4 font-semibold text-tablio-olive-ink transition-[filter,transform] duration-200 hover:brightness-110 active:scale-[0.99] disabled:opacity-50",
  dark: "inline-flex items-center justify-center gap-2 rounded-lg bg-guest-ink px-4 font-semibold text-tablio-card transition-[filter,transform] duration-200 hover:brightness-125 active:scale-[0.99] disabled:opacity-50",
  outline:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-guest-line bg-tablio-card px-4 font-semibold text-guest-ink transition-colors duration-200 hover:bg-guest-bg active:scale-[0.99] disabled:opacity-50",
  danger:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-status-alert/40 bg-tablio-card px-4 font-semibold text-status-alert transition-colors duration-200 hover:bg-status-alert-tint disabled:opacity-50",
  ghost: "inline-flex items-center justify-center gap-2 rounded-lg px-3 font-semibold text-guest-muted transition-colors duration-200 hover:bg-guest-chip hover:text-guest-ink disabled:opacity-50",
};

export const input =
  "h-11 w-full rounded-lg border border-guest-line bg-tablio-card px-3 text-[15px] outline-none transition-colors focus:border-guest-ink disabled:bg-guest-bg";

export function Card({ title, aside, children, className = "" }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`animate-enter rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4 shadow-[0_1px_2px_rgb(var(--t-shadow)/.04)] md:p-5 ${className}`}>
      {(title || aside) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="font-serif tracking-[-0.015em] text-lg font-medium md:text-xl">{title}</h2>}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="text-xs text-guest-muted">{hint}</span>}
    </label>
  );
}

/** A switch that looks like the design's lime toggle. */
export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-8 w-14 flex-none rounded-full transition-colors disabled:opacity-50 ${on ? "bg-tablio-olive" : "bg-guest-line"}`}
    >
      <span
        className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow-sm transition-all duration-300 ease-silk ${on ? "left-7" : "left-1"}`}
      />
    </button>
  );
}

/* ------------------------------------------------------------------ table states (fixed colours) */

export type TableState = "free" | "seated" | "ordering" | "waiting" | "ready" | "bill" | "calling";

export const TABLE_STATE: Record<TableState, { label: string; tile: string; pill: string }> = {
  free: { label: "E lirë", tile: "border border-guest-line bg-tablio-card text-guest-ink", pill: "bg-guest-chip text-guest-ink" },
  seated: { label: "Duke ngrënë", tile: "bg-tablio-chip text-guest-ink", pill: "bg-guest-chip text-guest-ink" },
  ordering: { label: "Duke porositur", tile: "bg-status-new-tint text-status-new", pill: "bg-status-new-tint text-status-new" },
  waiting: { label: "Pret ushqimin", tile: "bg-status-preparing-tint text-status-preparing-deep", pill: "bg-status-preparing-tint text-status-preparing-deep" },
  ready: { label: "Ushqimi gati", tile: "bg-status-ready text-tablio-on", pill: "bg-status-ready-tint text-status-ready-deep" },
  bill: { label: "Kërkon llogarinë", tile: "border-2 border-status-bill bg-status-bill-tint text-status-bill-deep", pill: "bg-status-bill-tint text-status-bill-deep" },
  calling: { label: "Thërret kamarierin", tile: "border-2 border-status-alert bg-status-alert-tint text-status-alert-deep", pill: "bg-status-alert-tint text-status-alert-deep" },
};

export const ORDER_STATUS: Record<string, { label: string; pill: string }> = {
  pending: { label: "E re", pill: "bg-status-new-tint text-status-new" },
  preparing: { label: "Në përgatitje", pill: "bg-status-preparing-tint text-status-preparing-deep" },
  ready: { label: "Gati", pill: "bg-status-ready-tint text-status-ready-deep" },
  served: { label: "Shërbyer", pill: "bg-guest-chip text-guest-ink" },
  voided: { label: "Anuluar", pill: "bg-status-alert-tint text-status-alert-deep" },
};

export function Pill({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold ${className}`}>{children}</span>;
}

export function Avatar({ name, size = 36, dark = false }: { name: string; size?: number; dark?: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      className={`flex flex-none items-center justify-center rounded-full font-semibold ${dark ? "bg-guest-ink text-tablio-on" : "bg-guest-chip text-guest-ink"}`}
    >
      {initialsOf(name)}
    </span>
  );
}

export const CONN_TEXT: Record<ConnState, string> = {
  live: "Në linjë",
  connecting: "Po lidhet…",
  reconnecting: "Po rilidhet…",
  offline: "Pa internet",
};

export function LivePill({ conn, dark = false }: { conn: ConnState; dark?: boolean }) {
  const live = conn === "live";
  return (
    <span
      role="status"
      data-testid="live-pill"
      data-state={conn}
      className={`inline-flex flex-none items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold ${
        live ? (dark ? "bg-status-ready text-tablio-on" : "bg-status-ready-tint text-status-ready-deep") : conn === "offline" ? "bg-status-alert-tint text-status-alert" : "bg-status-preparing-tint text-status-preparing-deep"
      }`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${live ? (dark ? "bg-tablio-card" : "bg-status-ready") : conn === "offline" ? "bg-status-alert" : "animate-pulse bg-status-preparing"}`} />
      {CONN_TEXT[conn]}
    </span>
  );
}

/** Full-width amber bar while the live link is down: what's on screen may be out of date. */
export function ReconnectBar({ conn }: { conn: ConnState }) {
  if (conn === "live" || conn === "connecting") return null;
  return (
    <div role="alert" className="flex flex-none items-center justify-center gap-2 bg-status-preparing px-4 py-2 text-[15px] font-semibold text-guest-ink">
      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-guest-ink" />
      {conn === "offline" ? "Pa internet – " : "Po rilidhet – "}të dhënat mund të jenë të vjetra; gjithçka rifreskohet vetë kur kthehet lidhja.
    </div>
  );
}

/* ------------------------------------------------------------------ screen states */

export function Skeleton({ rows = 3, className = "" }: { rows?: number; className?: string }) {
  return (
    <div className={`flex animate-pulse flex-col gap-3 ${className}`} aria-hidden="true" data-testid="skeleton">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-16 rounded-xl bg-guest-chip" />
      ))}
    </div>
  );
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-guest-line p-8 text-center">
      <span className="font-serif tracking-[-0.015em] text-lg font-medium">{title}</span>
      {body && <span className="max-w-sm text-[15px] text-guest-muted">{body}</span>}
      {action}
    </div>
  );
}

export function ErrorState({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-status-alert/40 bg-status-alert-tint p-6 text-center">
      <span className="font-semibold text-status-alert">Nuk u ngarkua</span>
      <span className="text-[15px] text-guest-ink">{text}</span>
      {onRetry && (
        <button onClick={onRetry} className={`${btn.outline} h-10`}>
          Provo sërish
        </button>
      )}
    </div>
  );
}

export function NoAccess({ what = "këtë faqe" }: { what?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-guest-line bg-tablio-card p-8 text-center">
      <span className="font-serif tracking-[-0.015em] text-lg font-medium">Nuk keni qasje</span>
      <span className="max-w-sm text-[15px] text-guest-muted">Roli juaj nuk lejon {what}. Pyesni pronarin e restorantit.</span>
    </div>
  );
}

/** Loading → error / no access → content; the last good data stays on screen while reloading. */
export function Loader<T>({ state, children, rows }: { state: Loaded<T>; children: (data: T) => ReactNode; rows?: number }) {
  if (state.forbidden) return <NoAccess />;
  if (state.data === null) {
    if (state.error) return <ErrorState text={state.error} onRetry={() => void state.reload()} />;
    return <Skeleton rows={rows} />;
  }
  return <>{children(state.data)}</>;
}

/* ------------------------------------------------------------------ alerts */

let audio: AudioContext | null = null;
/** A short two-tone chime (no sound file needed). Browsers allow it after the first tap. */
export function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const t = audio.currentTime;
    for (const [i, f] of [880, 1320].entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.3);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.16);
      o.stop(t + i * 0.16 + 0.32);
    }
  } catch {
    /* no audio on this device */
  }
}

export function buzz(pattern: number | number[] = [120, 60, 120]) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(pattern);
}

/** Calls *onLong* after holding for *ms*; a short tap calls *onTap*. Keyboard Enter = tap. */
export function usePress(onTap: () => void, onLong: () => void, ms = 650) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const start = () => {
    fired.current = false;
    timer.current = window.setTimeout(() => {
      fired.current = true;
      onLong();
    }, ms);
  };
  const end = () => window.clearTimeout(timer.current);
  return {
    onPointerDown: start,
    onPointerUp: end,
    onPointerLeave: end,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick: () => {
      if (!fired.current) onTap();
      fired.current = false;
    },
  };
}
