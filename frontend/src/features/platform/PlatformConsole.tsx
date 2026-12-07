/* /admin – Tablio super-admin console (English UI).
 *   /admin          platform metrics + every restaurant (plan, status, orders this month, last activity)
 *   /admin/r/:id    one restaurant: plan, trial, suspend / reactivate, support access, activity
 * Only platform tokens get in; anything else is sent to sign in. */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ApiError, api, enterSupport, isLoggedIn, logout } from "../../lib/api";

/* ------------------------------------------------------------------ types */

export interface PlatformRestaurant {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan: string;
  is_demo: boolean;
  live: boolean;
  created_at: string;
  trial_ends_at: string | null;
  branches: number;
  members: number;
  orders: number;
  orders_month: number;
  last_activity_at: string | null;
  owner_email: string;
  mrr: number;
}

export interface Metrics {
  active_tenants: number;
  paying_tenants: number;
  trial_tenants: number;
  suspended_tenants: number;
  new_this_month: number;
  total_orders: number;
  orders_month: number;
  mrr: number;
  currency: string;
  by_plan: Record<string, number>;
}

interface Plan {
  key: string;
  name: string;
  monthly_eur: number;
  branches: number | null;
  tables: number | null;
}

interface SupportSession {
  id: string;
  admin_email: string;
  reason: string;
  started_at: string;
  expires_at: string;
  ended_at: string | null;
  owners_notified: boolean;
  active: boolean;
}

interface Detail extends PlatformRestaurant {
  timezone: string;
  currency: string;
  default_language: string;
  live_at: string | null;
  plan_info: Plan;
  owners: { id: string; full_name: string; email: string; last_seen_at: string | null }[];
  support_sessions: SupportSession[];
  audit: { id: string; action: string; who: string; created_at: string; data: Record<string, unknown> }[];
}

/* ------------------------------------------------------------------ helpers */

const utc = (iso: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
const eur = (n: number) => `€${n.toLocaleString("en-IE")}`;
const day = (iso: string | null) => (iso ? utc(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
const time = (iso: string) => utc(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const min = Math.round((now - utc(iso).getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

const STATUS: Record<string, string> = {
  active: "bg-[#DDF3E4] text-[#17703F]",
  trial: "bg-[#E3ECFB] text-status-new",
  suspended: "bg-[#FDECEA] text-[#B42318]",
};

function StatusPill({ status }: { status: string }) {
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold capitalize ${STATUS[status] ?? "bg-guest-chip"}`}>{status}</span>;
}

const BTN = {
  primary: "inline-flex h-10 items-center justify-center rounded-xl bg-[#C8F135] px-4 font-bold text-guest-ink hover:brightness-95 disabled:opacity-50",
  dark: "inline-flex h-10 items-center justify-center rounded-xl bg-guest-ink px-4 font-bold text-white hover:bg-black disabled:opacity-50",
  outline: "inline-flex h-10 items-center justify-center rounded-xl border border-guest-line bg-white px-4 font-bold hover:bg-guest-bg disabled:opacity-50",
  danger: "inline-flex h-10 items-center justify-center rounded-xl border border-[#F3C2BD] bg-white px-4 font-bold text-status-alert hover:bg-[#FDECEA] disabled:opacity-50",
};
const INPUT = "h-10 w-full rounded-xl border border-guest-line bg-white px-3 outline-none focus:border-guest-ink";

function Box({ title, children, aside }: { title?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-guest-line bg-white p-5">
      {(title || aside) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="font-display text-lg font-bold">{title}</h2>}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

/** Loads a platform resource; a missing / non-platform sign-in goes to /login. */
function usePlatform<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const reload = useCallback(() => {
    api.get<T>(path).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setDenied(true);
        else setError(e instanceof Error ? e.message : "Could not load");
      },
    );
  }, [path]);
  useEffect(reload, [reload]);
  return { data, setData, error, denied, reload };
}

function Shell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  useEffect(() => {
    document.title = "Platform admin · Tablio";
  }, []);
  return (
    <div className="min-h-dvh bg-guest-bg text-guest-ink">
      <header className="flex h-16 items-center gap-3 border-b border-guest-line bg-white px-6">
        <Link to="/admin" className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-guest-ink" aria-hidden="true">
            <span className="h-3.5 w-3.5 rounded-full bg-[#C8F135]" />
          </span>
          <span className="font-display text-xl font-bold">tablio</span>
        </Link>
        <span className="rounded-full bg-[#C8F135] px-3 py-1 text-sm font-bold">Platform admin</span>
        <span className="flex-1" />
        <button
          type="button"
          className="text-sm font-semibold text-guest-muted hover:text-guest-ink"
          onClick={() => {
            logout();
            navigate("/login", { replace: true });
          }}
        >
          Sign out
        </button>
      </header>
      <main className="mx-auto flex max-w-[1200px] flex-col gap-5 p-6">{children}</main>
    </div>
  );
}

/* ------------------------------------------------------------------ list */

const FILTERS = ["all", "trial", "active", "suspended", "demo"] as const;
type Filter = (typeof FILTERS)[number];

export function PlatformHome() {
  const list = usePlatform<PlatformRestaurant[]>("/platform/restaurants");
  const metrics = usePlatform<Metrics>("/platform/metrics");
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (list.data ?? []).filter(
      (r) =>
        (filter === "all" || (filter === "demo" ? r.is_demo : r.status === filter && !r.is_demo)) &&
        (!term || `${r.name} ${r.slug} ${r.owner_email}`.toLowerCase().includes(term)),
    );
  }, [list.data, q, filter]);

  if (!isLoggedIn() || list.denied || metrics.denied) return <Navigate to="/login?next=/admin" replace />;
  const m = metrics.data;
  return (
    <Shell>
      <h1 className="font-display text-3xl font-bold">Restaurants</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6" aria-label="Platform metrics">
        <Metric label="Active restaurants" value={m?.active_tenants} sub={m ? `${m.new_this_month} new this month` : ""} />
        <Metric label="Paying" value={m?.paying_tenants} />
        <Metric label="On trial" value={m?.trial_tenants} />
        <Metric label="MRR" value={m ? eur(m.mrr) : undefined} sub="from plan prices" lime />
        <Metric label="Orders this month" value={m?.orders_month.toLocaleString("en-IE")} />
        <Metric label="Orders, all time" value={m?.total_orders.toLocaleString("en-IE")} sub={m && m.suspended_tenants ? `${m.suspended_tenants} suspended` : ""} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input className={`${INPUT} max-w-xs`} placeholder="Search name, slug or owner…" aria-label="Search restaurants" value={q} onChange={(e) => setQ(e.target.value)} />
        <div role="tablist" aria-label="Filter by status" className="flex gap-1">
          {FILTERS.map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} type="button" onClick={() => setFilter(f)} className={`h-10 rounded-xl px-3 text-sm font-semibold capitalize ${filter === f ? "bg-guest-ink text-white" : "bg-white text-guest-muted"}`}>
              {f}
            </button>
          ))}
        </div>
      </div>

      {list.error && <p role="alert" className="text-status-alert">{list.error}</p>}
      <div className="overflow-x-auto rounded-2xl border border-guest-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-guest-line text-guest-muted">
            <tr>
              {["Restaurant", "Plan", "Status", "Orders this month", "Last activity", "MRR"].map((h) => (
                <th key={h} className="px-4 py-3 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-b border-guest-line last:border-0 hover:bg-guest-bg" onClick={() => navigate(`/admin/r/${r.id}`)}>
                <td className="px-4 py-3">
                  <Link to={`/admin/r/${r.id}`} className="font-bold hover:underline" onClick={(e) => e.stopPropagation()}>
                    {r.name}
                  </Link>
                  {r.is_demo && <span className="ml-2 rounded bg-guest-chip px-2 py-0.5 text-xs font-bold">demo</span>}
                  {!r.live && <span className="ml-2 rounded bg-[#FCF0D6] px-2 py-0.5 text-xs font-bold text-[#9A5B00]">setting up</span>}
                  <span className="block font-mono text-xs text-guest-muted">/{r.slug} · {r.owner_email || "no owner"}</span>
                </td>
                <td className="px-4 py-3 capitalize">{r.plan}</td>
                <td className="px-4 py-3">
                  <StatusPill status={r.status} />
                </td>
                <td className="px-4 py-3 tabular-nums">{r.orders_month}</td>
                <td className="px-4 py-3 text-guest-muted">{ago(r.last_activity_at)}</td>
                <td className="px-4 py-3 tabular-nums">{r.mrr ? eur(r.mrr) : "–"}</td>
              </tr>
            ))}
            {list.data && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-guest-muted">
                  No restaurants match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <DemoPanel demo={list.data?.find((r) => r.is_demo) ?? null} onChange={list.reload} />
    </Shell>
  );
}

/* ------------------------------------------------------------------ the sales demo */

interface FromDemoResult {
  id: string;
  slug: string;
  dishes: number;
  invite_url: string;
  owner_emailed: boolean;
}

const slugFrom = (name: string) =>
  name
    .toLowerCase()
    .replace(/ë/g, "e")
    .replace(/ç/g, "c")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function DemoPanel({ demo, onChange }: { demo: PlatformRestaurant | null; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", slug: "", owner_name: "", owner_email: "" });
  const [slugEdited, setSlugEdited] = useState(false);
  const [created, setCreated] = useState<FromDemoResult | null>(null);

  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setError("");
    setNote("");
    try {
      return await fn();
    } catch (e) {
      const data = e instanceof ApiError ? (e.data as { suggestion?: string } | undefined) : undefined;
      setError(data?.suggestion ? `That address is taken – try ${data.suggestion}.` : e instanceof Error ? e.message : "Something went wrong");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    const r = await run(() => api.post<{ reset_at: string; orders: number }>("/platform/demo/reset", {}));
    if (r) {
      setNote(`Demo rebuilt – ${r.orders.toLocaleString("en-IE")} orders of history.`);
      onChange();
    }
  }

  async function create() {
    const r = await run(() => api.post<FromDemoResult>("/platform/restaurants/from-demo", { ...form, default_language: "sq" }));
    if (r) {
      setCreated(r);
      setForm({ name: "", slug: "", owner_name: "", owner_email: "" });
      setSlugEdited(false);
      onChange();
    }
  }

  const ready = form.name.trim() && form.slug && /\S+@\S+\.\S+/.test(form.owner_email);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Box title="Sales demo" aside={demo ? <a href="/demo" target="_blank" rel="noreferrer" className="text-sm font-semibold underline">Open the tour ↗</a> : null}>
        <p className="text-sm text-guest-muted">
          {demo
            ? `/${demo.slug} rebuilds itself every night with 30 days of orders. Visitors' changes disappear then. Last activity ${ago(demo.last_activity_at)}.`
            : "No demo yet – resetting creates it."}
        </p>
        <button type="button" className={`${BTN.dark} mt-3`} disabled={busy} onClick={() => void reset()}>
          {busy ? "Working…" : "Reset demo now"}
        </button>
        {note && <p role="status" className="mt-2 text-sm font-semibold">{note}</p>}
      </Box>

      <Box title="Create restaurant from demo">
        <p className="mb-3 text-sm text-guest-muted">Copies the demo menu (categories, dishes, prices, allergens) into a new restaurant on trial. No orders, tables or staff come along. The owner gets an invite and continues in the set-up wizard.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm font-semibold">
            Restaurant name
            <input
              className={INPUT}
              value={form.name}
              onChange={(e) => {
                const name = e.target.value;
                setForm((f) => ({ ...f, name, slug: slugEdited ? f.slug : slugFrom(name) }));
              }}
            />
          </label>
          <label className="text-sm font-semibold">
            Address (slug)
            <input
              className={`${INPUT} font-mono`}
              value={form.slug}
              onChange={(e) => {
                setSlugEdited(true);
                setForm((f) => ({ ...f, slug: slugFrom(e.target.value) }));
              }}
            />
          </label>
          <label className="text-sm font-semibold">
            Owner name
            <input className={INPUT} value={form.owner_name} onChange={(e) => setForm((f) => ({ ...f, owner_name: e.target.value }))} />
          </label>
          <label className="text-sm font-semibold">
            Owner email
            <input type="email" className={INPUT} value={form.owner_email} onChange={(e) => setForm((f) => ({ ...f, owner_email: e.target.value }))} />
          </label>
        </div>
        <button type="button" className={`${BTN.primary} mt-3`} disabled={busy || !ready} onClick={() => void create()}>
          Create from demo
        </button>
        {error && <p role="alert" className="mt-2 text-sm text-status-alert">{error}</p>}
        {created && (
          <div role="status" className="mt-3 rounded-xl bg-guest-bg p-3 text-sm">
            <p>
              <Link to={`/admin/r/${created.id}`} className="font-bold underline">/{created.slug}</Link> created with {created.dishes} dishes.{" "}
              {created.owner_emailed ? "The owner was emailed an invite." : "The invite email could not be sent – share this link:"}
            </p>
            <input readOnly aria-label="Owner invite link" className={`${INPUT} mt-2 font-mono text-xs`} value={created.invite_url} onFocus={(e) => e.target.select()} />
          </div>
        )}
      </Box>
    </div>
  );
}

function Metric({ label, value, sub, lime }: { label: string; value?: ReactNode; sub?: string; lime?: boolean }) {
  return (
    <div className={`rounded-2xl p-4 ${lime ? "bg-[#C8F135]" : "border border-guest-line bg-white"}`}>
      <p className="text-xs font-semibold text-guest-ink/70">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold tabular-nums">{value ?? "–"}</p>
      {sub && <p className="text-xs text-guest-ink/60">{sub}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ detail */

export function PlatformRestaurantPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const detail = usePlatform<Detail>(`/platform/restaurants/${id}`);
  const plans = usePlatform<Plan[]>("/platform/plans");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  const act = async (fn: () => Promise<Detail | void>, ok: string) => {
    setBusy(true);
    setNote(null);
    try {
      const d = await fn();
      if (d) detail.setData(d);
      else detail.reload();
      setNote({ text: ok, tone: "ok" });
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : "Failed", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (!isLoggedIn() || detail.denied) return <Navigate to={`/login?next=/admin/r/${id}`} replace />;
  const d = detail.data;
  if (!d)
    return (
      <Shell>
        <Link to="/admin" className="text-sm font-semibold text-guest-muted">
          ← All restaurants
        </Link>
        <p className={detail.error ? "text-status-alert" : "text-guest-muted"}>{detail.error ?? "Loading…"}</p>
      </Shell>
    );

  return (
    <Shell>
      <Link to="/admin" className="text-sm font-semibold text-guest-muted">
        ← All restaurants
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-3xl font-bold">{d.name}</h1>
        <StatusPill status={d.status} />
        {d.is_demo && <span className="rounded bg-guest-chip px-2 py-0.5 text-xs font-bold">demo</span>}
        <span className="font-mono text-sm text-guest-muted">/{d.slug}</span>
      </header>
      {note && (
        <p role={note.tone === "error" ? "alert" : "status"} className={`rounded-xl px-4 py-3 font-semibold ${note.tone === "error" ? "bg-[#FDECEA] text-status-alert" : "bg-[#F1FBD4]"}`}>
          {note.text}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-4">
          <Box title="Overview">
            <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              <Stat label="Orders this month" value={d.orders_month} />
              <Stat label="Orders, all time" value={d.orders} />
              <Stat label="Staff" value={d.members} />
              <Stat label="Branches" value={d.branches} />
              <Stat label="Created" value={day(d.created_at)} />
              <Stat label="Live since" value={d.live_at ? day(d.live_at) : "Setting up"} />
              <Stat label="Trial ends" value={d.status === "trial" ? day(d.trial_ends_at) : "–"} />
              <Stat label="Last activity" value={ago(d.last_activity_at)} />
            </dl>
            <h3 className="mt-4 text-sm font-bold">Owners</h3>
            <ul className="mt-1 text-sm">
              {d.owners.map((o) => (
                <li key={o.id}>
                  {o.full_name || o.email} · <a className="underline" href={`mailto:${o.email}`}>{o.email}</a>
                  <span className="text-guest-muted"> · seen {ago(o.last_seen_at)}</span>
                </li>
              ))}
              {d.owners.length === 0 && <li className="text-guest-muted">No owner account.</li>}
            </ul>
          </Box>

          <SupportBox detail={d} busy={busy} act={act} onOpen={(token) => {
            enterSupport(token, `/admin/r/${d.id}`);
            navigate(`/${d.slug}/admin`);
          }} />

          <Box title="Activity">
            <ul className="divide-y divide-guest-line text-sm">
              {d.audit.map((a) => (
                <li key={a.id} className="flex flex-wrap gap-x-3 py-2">
                  <span className="w-36 flex-none text-guest-muted">{time(a.created_at)}</span>
                  <span className="font-mono font-semibold">{a.action}</span>
                  <span className="text-guest-muted">{a.who}</span>
                  {typeof a.data?.reason === "string" && a.data.reason && <span className="w-full pl-36 text-guest-muted">“{a.data.reason}”</span>}
                  {typeof a.data?.path === "string" && <span className="font-mono text-xs text-guest-muted">{String(a.data.method)} {a.data.path}</span>}
                </li>
              ))}
              {d.audit.length === 0 && <li className="py-2 text-guest-muted">Nothing yet.</li>}
            </ul>
          </Box>
        </div>

        <div className="flex flex-col gap-4">
          <PlanBox detail={d} plans={plans.data ?? []} busy={busy} act={act} />
          <TrialBox detail={d} busy={busy} act={act} />
          <StatusBox detail={d} busy={busy} act={act} />
        </div>
      </div>
    </Shell>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl bg-guest-bg px-3 py-2">
      <dt className="text-xs text-guest-muted">{label}</dt>
      <dd className="font-bold tabular-nums">{value}</dd>
    </div>
  );
}

type Act = (fn: () => Promise<Detail | void>, ok: string) => Promise<void>;

function PlanBox({ detail, plans, busy, act }: { detail: Detail; plans: Plan[]; busy: boolean; act: Act }) {
  const [plan, setPlan] = useState(detail.plan);
  const [status, setStatus] = useState<"" | "trial" | "active">("");
  useEffect(() => setPlan(detail.plan), [detail.plan]);
  const suspended = detail.status === "suspended";
  return (
    <Box title="Plan" aside={<span className="text-sm text-guest-muted">{eur(detail.plan_info.monthly_eur)}/month</span>}>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Plan
          <select className={INPUT} value={plan} onChange={(e) => setPlan(e.target.value)}>
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} – {eur(p.monthly_eur)}/mo · {p.branches ?? "∞"} branches · {p.tables ?? "∞"} tables
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Billing status
          <select className={INPUT} value={status} disabled={suspended} onChange={(e) => setStatus(e.target.value as "" | "trial" | "active")}>
            <option value="">Keep “{detail.status}”</option>
            <option value="active">Paying (active)</option>
            <option value="trial">On trial</option>
          </select>
        </label>
        <button
          type="button"
          className={BTN.dark}
          disabled={busy || (plan === detail.plan && !status)}
          onClick={() =>
            act(
              () => api.put<Detail>(`/platform/restaurants/${detail.id}/plan`, { plan, ...(status ? { status } : {}) }),
              "Plan saved.",
            ).then(() => setStatus(""))
          }
        >
          Save plan
        </button>
        <p className="text-xs text-guest-muted">No payment provider is connected yet: this only changes Tablio’s records (and MRR).</p>
      </div>
    </Box>
  );
}

function TrialBox({ detail, busy, act }: { detail: Detail; busy: boolean; act: Act }) {
  const [days, setDays] = useState("14");
  const n = Number(days);
  const paying = detail.status === "active";
  return (
    <Box title="Trial">
      <p className="mb-3 text-sm text-guest-muted">{paying ? "Paying restaurants have no trial." : `Ends ${day(detail.trial_ends_at)}.`}</p>
      <div className="flex gap-2">
        <input className={`${INPUT} w-24`} inputMode="numeric" aria-label="Days to add" value={days} onChange={(e) => setDays(e.target.value)} disabled={paying} />
        <button
          type="button"
          className={BTN.outline}
          disabled={busy || paying || !(Number.isInteger(n) && n >= 1 && n <= 90)}
          onClick={() => act(() => api.post<Detail>(`/platform/restaurants/${detail.id}/trial`, { days: n }), `Trial extended by ${n} days.`)}
        >
          Extend trial
        </button>
      </div>
    </Box>
  );
}

function StatusBox({ detail, busy, act }: { detail: Detail; busy: boolean; act: Act }) {
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  if (detail.status === "suspended")
    return (
      <Box title="Suspended">
        <p className="mb-3 text-sm text-guest-muted">Guests can’t open the menu and staff can’t use Tablio. No data was deleted.</p>
        <button type="button" className={BTN.primary} disabled={busy} onClick={() => act(() => api.post<Detail>(`/platform/restaurants/${detail.id}/reactivate`, {}), "Restaurant reactivated.")}>
          Reactivate
        </button>
      </Box>
    );
  return (
    <Box title="Suspend">
      <p className="mb-3 text-sm text-guest-muted">Stops guest ordering and staff access immediately – even mid-service. Nothing is deleted.</p>
      <textarea className={`${INPUT} h-20 py-2`} aria-label="Reason for suspending" placeholder="Reason (shown in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <label className="my-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> I understand guests can’t order until it is reactivated
      </label>
      <button
        type="button"
        className={BTN.danger}
        disabled={busy || reason.trim().length < 5 || !confirm}
        onClick={() =>
          act(() => api.post<Detail>(`/platform/restaurants/${detail.id}/suspend`, { reason: reason.trim() }), "Restaurant suspended.").then(() => {
            setReason("");
            setConfirm(false);
          })
        }
      >
        Suspend restaurant
      </button>
    </Box>
  );
}

const DURATIONS = [15, 30, 60, 120, 240];

function SupportBox({ detail, busy, act, onOpen }: { detail: Detail; busy: boolean; act: Act; onOpen: (token: string) => void }) {
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setOpening(true);
    setError(null);
    try {
      const grant = await api.post<{ access_token: string }>(`/platform/restaurants/${detail.id}/support`, { reason: reason.trim(), minutes });
      onOpen(grant.access_token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      setOpening(false);
    }
  };
  return (
    <Box title="Support access">
      <p className="mb-3 text-sm text-guest-muted">
        Opens the restaurant’s admin as its owner for a limited time. The owners are emailed, every change is in the audit log, and they can end it.
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
        <input className={INPUT} aria-label="Reason for support access" placeholder="Reason, e.g. owner asked for help with the menu" value={reason} onChange={(e) => setReason(e.target.value)} />
        <select className={INPUT} aria-label="Duration" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {DURATIONS.map((m) => (
            <option key={m} value={m}>
              {m < 60 ? `${m} min` : `${m / 60} h`}
            </option>
          ))}
        </select>
        <button type="button" className={BTN.dark} disabled={opening || busy || reason.trim().length < 10} onClick={start}>
          {opening ? "Opening…" : "Open as support"}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-status-alert">{error}</p>}
      {detail.support_sessions.length > 0 && (
        <ul className="mt-4 divide-y divide-guest-line text-sm" aria-label="Support sessions">
          {detail.support_sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${s.active ? "bg-[#C8F135]" : "bg-guest-chip text-guest-muted"}`}>{s.active ? "active" : "ended"}</span>
              <span className="font-semibold">{s.admin_email}</span>
              <span className="text-guest-muted">
                {time(s.started_at)} → {time(s.ended_at ?? s.expires_at)}
                {!s.owners_notified && " · owners not emailed"}
              </span>
              <span className="w-full text-guest-muted">“{s.reason}”</span>
              {s.active && (
                <button type="button" className="text-sm font-semibold text-status-alert underline" disabled={busy} onClick={() => act(() => api.post(`/platform/restaurants/${detail.id}/support/${s.id}/end`, {}).then(() => undefined), "Support access ended.")}>
                  End now
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}
