/* /admin – Tablio super-admin console (English UI): every tenant, and a switch to turn one off
 * (is_active). New tenants are added with the CLI (`python -m app.cli add-tenant`, see README).
 * Only platform tokens get in; anything else is sent to sign in. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError, api, isLoggedIn, logout } from "../../lib/api";

export interface PlatformTenant {
  id: string;
  slug: string;
  name: string;
  subdomain: string | null;
  is_active: boolean;
  created_at: string;
  staff: number;
  orders: number;
}

const utc = (iso: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
const day = (iso: string) => utc(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function PlatformHome() {
  const navigate = useNavigate();
  const [tenants, setTenants] = useState<PlatformTenant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const load = useCallback(() => {
    api.get<PlatformTenant[]>("/platform/tenants").then(
      (rows) => {
        setTenants(rows);
        setError(null);
      },
      (e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setDenied(true);
        else setError(e instanceof Error ? e.message : "Could not load");
      },
    );
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    document.title = "Platform admin · Tablio";
  }, []);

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
      setTenants((list) => (list ?? []).map((x) => (x.id === t.id ? updated : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(null);
    }
  };

  if (!isLoggedIn() || denied) return <Navigate to="/login?next=/admin" replace />;
  const active = (tenants ?? []).filter((t) => t.is_active).length;

  return (
    <div className="min-h-dvh bg-tablio-bg text-tablio-ink">
      <header className="flex h-16 items-center gap-3 border-b border-tablio-line bg-tablio-card px-6">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-tablio-ink" aria-hidden="true">
          <span className="h-3 w-3 rounded-full bg-tablio-olive-tint" />
        </span>
        <span className="font-serif text-xl font-medium italic tracking-[-0.02em]">tablio</span>
        <span className="rounded-full bg-tablio-olive-tint px-3 py-1 text-sm font-semibold text-tablio-olive">Platform admin</span>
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
      <main className="mx-auto flex max-w-[1100px] flex-col gap-5 p-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1">
            <h1 className="font-serif tracking-[-0.015em] text-3xl font-medium">Tenants</h1>
            <p className="text-tablio-muted">
              {tenants ? `${active} active of ${tenants.length}` : "Loading…"} · add one with{" "}
              <code className="rounded bg-tablio-card px-1.5 py-0.5 text-sm">python -m app.cli add-tenant</code>
            </p>
          </div>
          <input
            className="h-10 w-full max-w-xs rounded-xl border border-tablio-line bg-tablio-card px-3 outline-none focus:border-tablio-ink"
            placeholder="Search name, slug or subdomain…"
            aria-label="Search tenants"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-tablio-error-tint px-4 py-3 text-sm font-semibold text-tablio-error">
            {error}
          </p>
        )}
        <div className="overflow-x-auto rounded-xl border border-tablio-line bg-tablio-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-tablio-line text-tablio-muted">
              <tr>
                {["Tenant", "Address", "Staff", "Orders", "Created", "Active"].map((h) => (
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
                    <span className="block font-semibold">{t.name}</span>
                    <span className="text-xs text-tablio-muted">{t.id}</span>
                  </td>
                  <td className="px-4 py-3">
                    <a href={`/${t.slug}/admin`} className="font-semibold hover:underline">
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
                      <span
                        className={`absolute top-1 h-5 w-5 rounded-full transition-all ${t.is_active ? "left-6 bg-tablio-olive" : "left-1 bg-tablio-card"}`}
                      />
                    </button>
                  </td>
                </tr>
              ))}
              {tenants && rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-tablio-muted">
                    No tenants match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
