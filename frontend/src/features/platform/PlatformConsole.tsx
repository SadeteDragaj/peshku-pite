/* /admin – Tablio console (English UI), for Tablio's own operators (super-admins):
 *   /admin          every restaurant, with a switch to turn one off
 *   /admin/new      add a restaurant and its first owner (one-time password shown once)
 *   /admin/t/:id    one restaurant: look (name, colours, font, logo, cover), guest app style
 *                   (background, text, corners, shadows, fonts), language, currency, time zone,
 *                   features, owners and links
 * Each restaurant then runs its own menu, tables and staff from /{slug}/manager.
 * Only platform tokens get in; anything else is sent to sign in. */

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ApiError, api, isLoggedIn, logout } from "../../lib/api";
import { bodyFontOf, fontOf, labelFontOf, loadExtraFont, loadFont } from "../tablet/fonts";
import { DEFAULT_STYLE, contrast, guestStyleCss, type Corners, type GuestStyle, type HeadingWeight } from "../tablet/theme";

export interface PlatformTenant {
  id: string;
  slug: string;
  name: string;
  subdomain: string | null;
  is_active: boolean;
  created_at: string;
  staff: number;
  orders: number;
  logo_url?: string;
  accent_color?: string;
}

export interface TenantDetail extends PlatformTenant {
  logo_url: string;
  cover_image_url: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  font_family: string;
  default_language: string;
  currency: string;
  time_zone: string;
  features: Record<string, boolean>;
  style: GuestStyle;
  owners: { email: string; full_name: string }[];
  menu_items: number;
  tables: number;
}

interface Options {
  fonts: Record<string, string>;
  body_fonts: Record<string, string>;
  label_fonts: Record<string, string>;
  corners: string[];
  heading_weights: string[];
  features: string[];
  languages: string[];
}

const FEATURE_LABEL: Record<string, string> = {
  call_waiter: "Guests can call the waiter",
  request_bill: "Guests can ask for the bill",
  ratings: "Ratings after the meal",
  allergens: "Allergen tags on the menu",
  english_menu: "English menu",
  tablet_pairing: "Pair tablets with a code",
  analytics: "Analytics page",
  inventory: "Inventory (stock)",
};
const LANGUAGE_LABEL: Record<string, string> = { sq: "Albanian", en: "English" };
const CORNER_LABEL: Record<string, string> = { rounded: "Rounded", soft: "Soft", square: "Square" };
const WEIGHT_LABEL: Record<string, string> = { "": "Each screen's own", light: "Light", regular: "Regular", medium: "Medium", bold: "Bold" };

const utc = (iso: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
const day = (iso: string) => utc(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** Dark text on light accents, white on dark ones – as the guest app does (WCAG relative luminance). */
export function inkOn(hex: string): "#16181A" | "#FFFFFF" {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return "#FFFFFF";
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? "#16181A" : "#FFFFFF";
}
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-IE")} ${n === 1 ? one : many}`;

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/** "Salt Prishtinë" → "salt-prishtine": the address the restaurant gets (/{slug}). */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/* ------------------------------------------------------------------ shell */

function useDenied() {
  const [denied, setDenied] = useState(false);
  const check = useCallback((e: unknown) => {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      setDenied(true);
      return true;
    }
    return false;
  }, []);
  return { denied, check };
}

function Shell({ children, title }: { children: ReactNode; title: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    document.title = `${title} · Tablio`;
  }, [title]);
  return (
    <div className="min-h-dvh bg-tablio-bg text-tablio-ink">
      <header className="flex h-16 items-center gap-3 border-b border-tablio-line bg-tablio-card px-6">
        <Link to="/admin" className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-tablio-ink" aria-hidden="true">
            <span className="h-3 w-3 rounded-full bg-tablio-olive-tint" />
          </span>
          <span className="font-serif text-xl font-medium italic tracking-[-0.02em]">tablio</span>
        </Link>
        <span className="rounded-full bg-tablio-olive-tint px-3 py-1 text-sm font-semibold text-tablio-olive">Console</span>
        <span className="flex-1" />
        <button
          type="button"
          className="text-sm font-semibold text-tablio-muted hover:text-tablio-ink"
          onClick={() => {
            logout();
            navigate("/login", { replace: true });
          }}
        >
          Sign out
        </button>
      </header>
      <main className="mx-auto flex max-w-[1100px] flex-col gap-5 p-6">{children}</main>
    </div>
  );
}

const field = "h-11 w-full rounded-xl border border-tablio-line bg-tablio-card px-3 outline-none focus:border-tablio-ink";
const primaryBtn = "inline-flex h-11 items-center justify-center rounded-xl bg-tablio-ink px-5 font-semibold text-tablio-on hover:opacity-90 disabled:opacity-40";
const outlineBtn = "inline-flex h-11 items-center justify-center rounded-xl border border-tablio-line bg-tablio-card px-4 font-semibold hover:bg-tablio-chip disabled:opacity-40";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{label}</span>
        {children}
      </label>
      {hint && <span className="text-xs text-tablio-muted">{hint}</span>}
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-4 rounded-[18px] border border-tablio-line/70 bg-tablio-card p-5">
      <header className="flex items-baseline justify-between gap-3">
        <h2 className="font-serif text-xl font-medium tracking-[-0.015em]">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

function ErrorBox({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-xl bg-tablio-error-tint px-4 py-3 text-sm font-semibold text-tablio-error">
      {text}
    </p>
  );
}

/** A colour: the picker and the hex code side by side. */
function ColorField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <span className="flex gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000"}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-11 w-14 flex-none cursor-pointer rounded-xl border border-tablio-line bg-tablio-card p-1"
        />
        <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value.trim())} maxLength={7} className={`${field} font-mono uppercase`} />
      </span>
    </Field>
  );
}

/** How guests will see it: cover, logo, name in the chosen font, a dish card, chips and the accent
 * button – drawn with the guest app's own tokens and the restaurant's style. */
function Preview({ name, logo, cover, primary, accent, font, style }: { name: string; logo: string; cover: string; primary: string; accent: string; font: string; style?: GuestStyle }) {
  useEffect(() => loadFont(font), [font]);
  const body = style && style.body_font !== "manrope" ? bodyFontOf(style.body_font) : null;
  const label = style && style.label_font !== "body" ? labelFontOf(style.label_font) : null;
  useEffect(() => {
    if (body) loadExtraFont(body.key);
    if (label) loadExtraFont(label.key);
  }, [body, label]);
  const css = guestStyleCss(style, body?.family ?? "", label?.family ?? "", "[data-guest-preview]");
  const display = { fontFamily: fontOf(font).family };
  return (
    <div data-testid="look-preview" data-guest-preview="" className="overflow-hidden rounded-[18px] border border-tablio-line bg-guest-bg text-guest-ink">
      {css && <style>{css}</style>}
      <div className="relative flex h-36 items-end p-4" style={{ background: cover ? `center / cover no-repeat url("${cover}")` : primary }}>
        <span className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" aria-hidden="true" />
        <span className="relative flex items-center gap-3 text-white">
          {logo ? (
            <img src={logo} alt="" className="h-12 w-12 rounded-full bg-white object-cover" />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20 text-lg">{name[0] ?? "?"}</span>
          )}
          <span className="font-display text-2xl" style={display}>
            {name || "Restaurant name"}
          </span>
        </span>
      </div>
      <div className="flex flex-col gap-3 p-4">
        <span className="label-caps text-guest-muted">Mirë se vini</span>
        <div className="flex gap-2">
          <span className="rounded-pill bg-guest-ink px-3 py-1.5 text-[13px] font-semibold text-guest-card">Antipasta</span>
          <span className="rounded-pill border border-guest-line px-3 py-1.5 text-[13px] font-semibold">Sallata</span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-card bg-guest-card p-3 shadow-soft">
          <span className="flex min-w-0 flex-col">
            <span className="font-display text-lg font-medium" style={display}>
              Pjata e shtëpisë
            </span>
            <span className="truncate text-sm text-guest-muted">përbërës të freskët, salcë e shtëpisë</span>
          </span>
          <span className="flex-none rounded-pill px-4 py-2 text-sm font-semibold" style={{ background: accent, color: inkOn(accent) }}>
            Shto
          </span>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ list */

export function PlatformHome() {
  const [tenants, setTenants] = useState<PlatformTenant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { denied, check } = useDenied();
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const load = useCallback(() => {
    api.get<PlatformTenant[]>("/platform/tenants").then(
      (rows) => {
        setTenants(rows);
        setError(null);
      },
      (e) => check(e) || setError(e instanceof Error ? e.message : "Could not load"),
    );
  }, [check]);
  useEffect(load, [load]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (tenants ?? []).filter((t) => !term || `${t.name} ${t.slug} ${t.subdomain ?? ""}`.toLowerCase().includes(term));
  }, [tenants, q]);

  const toggle = async (t: PlatformTenant) => {
    const off = t.is_active;
    if (off && !window.confirm(`Switch ${t.name} off? Its guests and staff are locked out until you switch it on again.`)) return;
    setBusy(t.id);
    setError(null);
    try {
      const updated = await api.put<PlatformTenant>(`/platform/tenants/${t.id}/active`, { is_active: !off });
      setTenants((list) => (list ?? []).map((x) => (x.id === t.id ? { ...x, ...updated } : x)));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  if (!isLoggedIn() || denied) return <Navigate to="/login?next=/admin" replace />;
  const active = (tenants ?? []).filter((t) => t.is_active).length;

  return (
    <Shell title="Restaurants">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="font-serif text-3xl font-medium tracking-[-0.015em]">Restaurants</h1>
          <p className="text-tablio-muted">{tenants ? `${active} active of ${tenants.length}` : "Loading…"} · each has its own look, menu, tables and staff</p>
        </div>
        <input className={`${field} max-w-xs`} placeholder="Search name, slug or subdomain…" aria-label="Search tenants" value={q} onChange={(e) => setQ(e.target.value)} />
        <Link to="/admin/new" className={primaryBtn}>
          + Add restaurant
        </Link>
      </div>
      <ErrorBox text={error} />
      <div className="overflow-x-auto rounded-xl border border-tablio-line bg-tablio-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-tablio-line text-tablio-muted">
            <tr>
              {["Restaurant", "Address", "Staff", "Orders", "Created", "Active", ""].map((h) => (
                <th key={h} className="px-4 py-3 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-b border-tablio-line last:border-0">
                <td className="px-4 py-3">
                  <Link to={`/admin/t/${t.id}`} className="flex items-center gap-3 hover:underline">
                    {t.logo_url ? (
                      <img src={t.logo_url} alt="" className="h-9 w-9 flex-none rounded-full bg-tablio-chip object-cover" />
                    ) : (
                      <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-tablio-ink font-semibold text-tablio-on" style={t.accent_color ? { background: t.accent_color } : undefined} aria-hidden="true">
                        {t.name[0]}
                      </span>
                    )}
                    <span className="font-semibold">{t.name}</span>
                  </Link>
                </td>
                <td className="px-4 py-3">
                  <a href={`/${t.slug}/manager`} className="font-semibold hover:underline">
                    /{t.slug}
                  </a>
                  {t.subdomain && <span className="block text-xs text-tablio-muted">{t.subdomain}</span>}
                </td>
                <td className="px-4 py-3 tabular-nums">{t.staff}</td>
                <td className="px-4 py-3 tabular-nums">{t.orders.toLocaleString("en-IE")}</td>
                <td className="px-4 py-3">{day(t.created_at)}</td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={t.is_active}
                    aria-label={`${t.name} active`}
                    disabled={busy === t.id}
                    onClick={() => void toggle(t)}
                    className={`relative h-7 w-12 rounded-full transition-colors disabled:opacity-50 ${t.is_active ? "bg-tablio-ink" : "bg-tablio-line"}`}
                  >
                    <span className={`absolute top-1 h-5 w-5 rounded-full transition-all ${t.is_active ? "left-6 bg-tablio-olive" : "left-1 bg-tablio-card"}`} />
                  </button>
                </td>
                <td className="px-4 py-3 text-right">
                  <Link to={`/admin/t/${t.id}`} className="font-semibold text-tablio-muted hover:text-tablio-ink" aria-label={`Open ${t.name}`}>
                    Open →
                  </Link>
                </td>
              </tr>
            ))}
            {tenants && rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-tablio-muted">
                  {tenants.length ? "No restaurants match." : "No restaurants yet – add the first one."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------------ add */

interface CreatedReply {
  tenant: TenantDetail;
  owner_email: string;
  temporary_password: string;
}

export function NewRestaurant() {
  const { denied, check } = useDenied();
  const [options, setOptions] = useState<Options | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [primary, setPrimary] = useState("#3F4A3A");
  const [accent, setAccent] = useState("#3F4A3A");
  const [font, setFont] = useState("fraunces");
  const [language, setLanguage] = useState("sq");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<CreatedReply | null>(null);

  useEffect(() => {
    api.get<Options>("/platform/options").then(setOptions, check);
  }, [check]);
  const address = slugTouched ? slug : slugify(name);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setMade(
        await api.post<CreatedReply>("/platform/tenants", {
          name: name.trim(),
          slug: address,
          owner_name: ownerName.trim(),
          owner_email: ownerEmail.trim(),
          primary_color: primary,
          accent_color: accent,
          font_family: font,
          default_language: language,
        }),
      );
    } catch (err) {
      if (!check(err)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  if (!isLoggedIn() || denied) return <Navigate to="/login?next=/admin" replace />;
  if (made) return <Welcome made={made} />;
  return (
    <Shell title="Add restaurant">
      <p>
        <Link to="/admin" className="text-sm font-semibold text-tablio-muted hover:text-tablio-ink">
          ← Restaurants
        </Link>
      </p>
      <h1 className="font-serif text-3xl font-medium tracking-[-0.015em]">Add a restaurant</h1>
      <form onSubmit={submit} className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <Section title="Restaurant">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <input required value={name} onChange={(e) => setName(e.target.value)} maxLength={160} placeholder="e.g. Salt Prishtina" className={field} />
              </Field>
              <Field label="Address" hint={`Guests and staff open /${address || "…"}`}>
                <input
                  required
                  value={address}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                  maxLength={63}
                  className={`${field} font-mono`}
                />
              </Field>
            </div>
          </Section>
          <Section title="First owner">
            <p className="-mt-2 text-sm text-tablio-muted">They sign in with a one-time password shown after you add the restaurant, then add managers, waiters and kitchen staff themselves.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Owner's name">
                <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} maxLength={120} className={field} />
              </Field>
              <Field label="Owner's email">
                <input required type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} maxLength={254} className={field} />
              </Field>
            </div>
          </Section>
          <Section title="Look">
            <div className="grid gap-4 sm:grid-cols-2">
              <ColorField label="Main colour" value={primary} onChange={setPrimary} hint="Headers and the cover when there's no photo" />
              <ColorField label="Accent colour" value={accent} onChange={setAccent} hint="Buttons guests press – must be readable" />
              <Field label="Heading font">
                <select value={font} onChange={(e) => setFont(e.target.value)} className={field}>
                  {Object.entries(options?.fonts ?? { fraunces: "Fraunces" }).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Menu language">
                <select value={language} onChange={(e) => setLanguage(e.target.value)} className={field}>
                  {(options?.languages ?? ["sq", "en"]).map((l) => (
                    <option key={l} value={l}>
                      {LANGUAGE_LABEL[l] ?? l}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="text-sm text-tablio-muted">Add the logo and a cover photo on the restaurant's page right after.</p>
          </Section>
          <ErrorBox text={error} />
          <div className="flex justify-end gap-2">
            <Link to="/admin" className={outlineBtn}>
              Cancel
            </Link>
            <button type="submit" disabled={busy || !name.trim() || !address || !ownerEmail.trim()} className={primaryBtn}>
              {busy ? "Adding…" : "Add restaurant"}
            </button>
          </div>
        </div>
        <div className="lg:sticky lg:top-6">
          <Preview name={name} logo="" cover="" primary={primary} accent={accent} font={font} />
        </div>
      </form>
    </Shell>
  );
}

function Welcome({ made }: { made: CreatedReply }) {
  const t = made.tenant;
  const origin = window.location.origin;
  const rows: [string, string][] = [
    ["Sign in", `${origin}/login`],
    ["Owner's email", made.owner_email],
    ["One-time password", made.temporary_password],
    ["Manager panel", `${origin}/${t.slug}/manager`],
  ];
  return (
    <Shell title={`${t.name} added`}>
      <div className="mx-auto flex w-full max-w-[620px] flex-col gap-5">
        <h1 className="font-serif text-3xl font-medium tracking-[-0.015em]">{t.name} is ready</h1>
        <p className="text-tablio-muted">Send these to the owner. The password is shown only now – they change it after signing in.</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 rounded-[18px] border border-tablio-line bg-tablio-card p-5 text-[15px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-tablio-muted">{k}</dt>
              <dd className={`break-all font-semibold ${k === "One-time password" ? "font-mono" : ""}`} data-testid={k === "One-time password" ? "tenant-password" : undefined}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={outlineBtn} onClick={() => void navigator.clipboard?.writeText(rows.map(([k, v]) => `${k}: ${v}`).join("\n"))}>
            Copy all
          </button>
          <Link to={`/admin/t/${t.id}`} className={primaryBtn}>
            Add logo & cover →
          </Link>
        </div>
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------------ one restaurant */

type Draft = Pick<TenantDetail, "name" | "primary_color" | "secondary_color" | "accent_color" | "font_family" | "default_language" | "currency" | "time_zone" | "features" | "style">;
const KEYS: (keyof Draft)[] = ["name", "primary_color", "secondary_color", "accent_color", "font_family", "default_language", "currency", "time_zone", "features", "style"];

/** Only the fields that differ from what is saved. */
export function changedFields(saved: Draft, draft: Draft): Partial<Draft> {
  const out: Partial<Draft> = {};
  for (const k of KEYS) if (JSON.stringify(saved[k]) !== JSON.stringify(draft[k])) (out as Record<string, unknown>)[k] = draft[k];
  return out;
}

function ImagePick({ kind, label, url, busy, onFile }: { kind: "logo" | "cover"; label: string; url: string; busy: boolean; onFile: (f: File | undefined) => void }) {
  return (
    <div className="flex items-center gap-4">
      <span className={`flex flex-none items-center justify-center overflow-hidden border border-tablio-line bg-tablio-chip ${kind === "logo" ? "h-16 w-16 rounded-full" : "h-16 w-28 rounded-xl"}`}>
        {url ? <img src={url} alt={label} className="h-full w-full object-cover" /> : <span className="text-xs text-tablio-faint">none</span>}
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-sm font-semibold">{label}</span>
        <label className={`${outlineBtn} h-9 cursor-pointer text-sm`}>
          {busy ? "Uploading…" : url ? "Replace" : "Upload"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={`Upload ${label.toLowerCase()}`} onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
      </span>
    </div>
  );
}

export function RestaurantPage() {
  const { id = "" } = useParams();
  const { denied, check } = useDenied();
  const [t, setT] = useState<TenantDetail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const take = (d: TenantDetail) => {
    setT(d);
    setDraft(Object.fromEntries(KEYS.map((k) => [k, k === "style" ? { ...DEFAULT_STYLE, ...(d.style ?? {}) } : d[k]])) as Draft);
  };
  useEffect(() => {
    api.get<TenantDetail>(`/platform/tenants/${id}`).then(take, (e) => check(e) || setError(message(e)));
    api.get<Options>("/platform/options").then(setOptions, check);
  }, [id, check]);

  if (!isLoggedIn() || denied) return <Navigate to="/login?next=/admin" replace />;
  if (!t || !draft) {
    return (
      <Shell title="Restaurant">
        <ErrorBox text={error} />
        {!error && <p className="text-tablio-muted">Loading…</p>}
      </Shell>
    );
  }
  const set = (p: Partial<Draft>) => {
    setSaved(false);
    setDraft({ ...draft, ...p });
  };
  const changes = changedFields({ ...t, style: { ...DEFAULT_STYLE, ...(t.style ?? {}) } }, draft);
  const setStyle = (p: Partial<GuestStyle>) => set({ style: { ...draft.style, ...p } });
  const ownColours = !!(draft.style.background && draft.style.text);
  const readable = ownColours ? contrast(draft.style.background, draft.style.text) : 0;
  const dirty = Object.keys(changes).length > 0;

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      take(await api.patch<TenantDetail>(`/platform/tenants/${t.id}`, changes));
      setSaved(true);
    } catch (e) {
      if (!check(e)) setError(message(e));
    } finally {
      setBusy(null);
    }
  };
  const upload = async (kind: "logo" | "cover", file: File | undefined) => {
    if (!file) return;
    setBusy(kind);
    setError(null);
    try {
      setT(await api.upload<TenantDetail>(`/platform/tenants/${t.id}/images/${kind}`, file, file.name)); // unsaved edits stay in the draft
    } catch (e) {
      if (!check(e)) setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Shell title={t.name}>
      <p>
        <Link to="/admin" className="text-sm font-semibold text-tablio-muted hover:text-tablio-ink">
          ← Restaurants
        </Link>
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="font-serif text-3xl font-medium tracking-[-0.015em]">{t.name}</h1>
          <p className="text-tablio-muted">
            /{t.slug} · {t.staff} staff · {plural(t.tables, "table", "tables")} · {plural(t.menu_items, "dish", "dishes")} · {plural(t.orders, "order", "orders")} ·{" "}
            {t.is_active ? "active" : "switched off"}
          </p>
        </div>
        <a href={`/${t.slug}/manager`} className={outlineBtn}>
          Manager panel ↗
        </a>
        <a href={`/${t.slug}`} className={outlineBtn}>
          Restaurant page ↗
        </a>
      </div>
      <ErrorBox text={error} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          <Section title="Look">
            <div className="grid gap-4 sm:grid-cols-2">
              <ImagePick kind="logo" label="Logo" url={t.logo_url} busy={busy === "logo"} onFile={(f) => void upload("logo", f)} />
              <ImagePick kind="cover" label="Cover photo" url={t.cover_image_url} busy={busy === "cover"} onFile={(f) => void upload("cover", f)} />
            </div>
            <Field label="Name">
              <input value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={160} className={field} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <ColorField label="Main colour" value={draft.primary_color} onChange={(v) => set({ primary_color: v })} />
              <ColorField label="Second colour" value={draft.secondary_color} onChange={(v) => set({ secondary_color: v })} />
              <ColorField label="Accent colour" value={draft.accent_color} onChange={(v) => set({ accent_color: v })} hint="Must be readable on buttons" />
            </div>
            <Field label="Heading font">
              <select value={draft.font_family} onChange={(e) => set({ font_family: e.target.value })} className={field}>
                {Object.entries(options?.fonts ?? { [draft.font_family]: draft.font_family }).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </Section>
          <Section title="Guest app style">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-tablio-line px-3 py-2.5">
              <span className="text-sm">Own background and text colours</span>
              <input
                type="checkbox"
                role="switch"
                aria-label="Own background and text colours"
                checked={ownColours}
                onChange={(e) => setStyle(e.target.checked ? { background: "#F4F1EA", text: "#1F211C" } : { background: "", text: "" })}
                className="h-5 w-5 accent-tablio-ink"
              />
            </label>
            {ownColours && (
              <div className="grid gap-4 sm:grid-cols-2">
                <ColorField label="Background" value={draft.style.background} onChange={(v) => setStyle({ background: v })} hint="Cards, chips and lines are made from it" />
                <ColorField
                  label="Text colour"
                  value={draft.style.text}
                  onChange={(v) => setStyle({ text: v })}
                  hint={readable && readable < 4.5 ? `Hard to read: ${readable.toFixed(1)}:1, needs 4.5:1` : `Readable: ${readable.toFixed(1)}:1`}
                />
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold">Corners</span>
                <div role="radiogroup" aria-label="Corners" className="flex gap-1 rounded-xl border border-tablio-line p-1">
                  {(options?.corners ?? ["rounded", "soft", "square"]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={draft.style.corners === c}
                      onClick={() => setStyle({ corners: c as Corners })}
                      className={`h-9 flex-1 rounded-lg text-sm font-semibold ${draft.style.corners === c ? "bg-tablio-ink text-tablio-card" : "text-tablio-muted"}`}
                    >
                      {CORNER_LABEL[c] ?? c}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center justify-between gap-3 self-end rounded-xl border border-tablio-line px-3 py-2.5">
                <span className="text-sm">Soft shadows (off = thin lines)</span>
                <input type="checkbox" role="switch" aria-label="Soft shadows" checked={draft.style.shadows} onChange={(e) => setStyle({ shadows: e.target.checked })} className="h-5 w-5 accent-tablio-ink" />
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Body text font">
                <select value={draft.style.body_font} onChange={(e) => setStyle({ body_font: e.target.value })} className={field}>
                  {Object.entries(options?.body_fonts ?? { [draft.style.body_font]: draft.style.body_font }).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Small labels font">
                <select value={draft.style.label_font} onChange={(e) => setStyle({ label_font: e.target.value })} className={field}>
                  {Object.entries(options?.label_fonts ?? { [draft.style.label_font]: draft.style.label_font }).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Heading weight">
                <select value={draft.style.heading_weight} onChange={(e) => setStyle({ heading_weight: e.target.value as HeadingWeight })} className={field}>
                  {["", ...(options?.heading_weights ?? [])].map((w) => (
                    <option key={w} value={w}>
                      {WEIGHT_LABEL[w] ?? w}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Section>
          <Section title="Language, money and time">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Menu language">
                <select value={draft.default_language} onChange={(e) => set({ default_language: e.target.value })} className={field}>
                  {(options?.languages ?? [draft.default_language]).map((l) => (
                    <option key={l} value={l}>
                      {LANGUAGE_LABEL[l] ?? l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Currency">
                <input value={draft.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} maxLength={3} className={`${field} font-mono`} />
              </Field>
              <Field label="Time zone">
                <input value={draft.time_zone} onChange={(e) => set({ time_zone: e.target.value })} className={field} />
              </Field>
            </div>
          </Section>
          <Section title="Features">
            <ul className="grid gap-2 sm:grid-cols-2">
              {(options?.features ?? Object.keys(draft.features)).map((f) => (
                <li key={f}>
                  <label className="flex items-center justify-between gap-3 rounded-xl border border-tablio-line px-3 py-2.5">
                    <span className="text-sm">{FEATURE_LABEL[f] ?? f}</span>
                    <input type="checkbox" role="switch" aria-label={FEATURE_LABEL[f] ?? f} checked={!!draft.features[f]} onChange={(e) => set({ features: { ...draft.features, [f]: e.target.checked } })} className="h-5 w-5 accent-tablio-ink" />
                  </label>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Owners">
            <ul className="flex flex-col gap-1 text-[15px]">
              {t.owners.map((o) => (
                <li key={o.email}>
                  <b className="font-semibold">{o.full_name || o.email.split("@")[0]}</b> <span className="text-tablio-muted">{o.email}</span>
                </li>
              ))}
              {!t.owners.length && <li className="text-tablio-muted">No owner yet.</li>}
            </ul>
            <p className="text-sm text-tablio-muted">Owners add managers, waiters and kitchen staff in the manager panel → Stafi.</p>
          </Section>
        </div>
        <div className="flex flex-col gap-3 lg:sticky lg:top-6">
          <Preview name={draft.name} logo={t.logo_url} cover={t.cover_image_url} primary={draft.primary_color} accent={draft.accent_color} font={draft.font_family} style={draft.style} />
          <button type="button" onClick={() => void save()} disabled={!dirty || busy === "save"} className={primaryBtn}>
            {busy === "save" ? "Saving…" : dirty ? "Save changes" : saved ? "Saved ✓" : "No changes"}
          </button>
          {dirty && (
            <button type="button" className={outlineBtn} onClick={() => take(t)}>
              Discard
            </button>
          )}
        </div>
      </div>
    </Shell>
  );
}
