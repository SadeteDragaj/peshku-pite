/* Login page for staff (owner / manager / waiter / kitchen) and platform admins. */

import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, login } from "../lib/api";
import { tenantPath } from "../lib/tenant";
import { TenantProvider, useTenant } from "../lib/tenantConfig";
import { HOME_BY_ROLE } from "../features/staff/StaffShell";

/** "/kafe-terra/kitchen" → "kafe-terra": sign into the restaurant the user was heading to. */
const slugOf = (path: string | null) => (path && /^\/[^/]+\/[^/]/.test(path) ? path.split("/")[1] : undefined);

/** The sign-in page wears the look of the restaurant the person was heading to (if any). */
export default function LoginPage() {
  const [search] = useSearchParams();
  const slug = slugOf(search.get("next"));
  return slug ? (
    <TenantProvider slug={slug}>
      <LoginForm />
    </TenantProvider>
  ) : (
    <LoginForm />
  );
}

function LoginForm() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const { config } = useTenant();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = search.get("next");
      let result;
      try {
        result = await login(email.trim(), password, slugOf(next));
      } catch (err) {
        // Not a member of the restaurant in `next`: sign into their own instead
        if (!(err instanceof ApiError && err.status === 401 && slugOf(next))) throw err;
        result = await login(email.trim(), password);
      }
      if (result.role === "superadmin") {
        navigate("/admin", { replace: true });
        return;
      }
      const home = tenantPath(result.restaurant_slug, HOME_BY_ROLE[result.role] ?? "");
      const sameRestaurant = next && slugOf(next) === result.restaurant_slug;
      navigate(sameRestaurant ? next : home, { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Email ose fjalëkalim i gabuar."
          : err instanceof ApiError && err.detail === "tenant_inactive"
            ? "Ky restorant nuk është aktiv për momentin."
            : "Nuk u lidh me serverin.",
      );
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-tablio-bg p-6 text-tablio-ink">
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5 rounded-[28px] bg-tablio-card p-10 shadow-sm">
        {config?.logo_url ? (
          <img src={config.logo_url} alt={config.name} className="mx-auto h-32 w-32 object-contain" />
        ) : config ? (
          <p className="text-center font-serif tracking-[-0.015em] text-2xl font-medium">{config.name}</p>
        ) : (
          <span className="mx-auto flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-tablio-ink" aria-hidden="true">
              <span className="h-3 w-3 rounded-full bg-tablio-olive-tint" />
            </span>
            <span className="font-serif text-2xl font-medium italic tracking-[-0.02em]">tablio</span>
          </span>
        )}
        <h1 className="text-center font-serif tracking-[-0.015em] text-3xl font-medium">Hyrja e stafit</h1>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Email
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 rounded-xl border border-tablio-line bg-tablio-bg px-4 text-base font-normal outline-none focus:border-tablio-ink"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Fjalëkalimi
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-12 rounded-xl border border-tablio-line bg-tablio-bg px-4 text-base font-normal outline-none focus:border-tablio-ink"
          />
        </label>
        {error && (
          <p role="alert" className="rounded-xl bg-tablio-error-tint px-4 py-3 text-sm font-semibold text-tablio-error">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="h-14 rounded-full bg-tablio-olive text-lg font-semibold text-tablio-olive-ink transition-[filter] hover:brightness-110 disabled:opacity-60"
        >
          {busy ? "Po hyn…" : "Hyr"}
        </button>
      </form>
    </div>
  );
}
