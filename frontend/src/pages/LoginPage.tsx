/* Login page for staff (owner / manager / waiter / kitchen) and platform admins. */

import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, login } from "../lib/api";
import { tenantPath } from "../lib/tenant";
import { HOME_BY_ROLE } from "../features/staff/StaffShell";

/** "/peshku-i-pite/kitchen" → "peshku-i-pite": sign into the restaurant the user was heading to. */
const slugOf = (path: string | null) => (path && /^\/[^/]+\/[^/]/.test(path) ? path.split("/")[1] : undefined);

export default function LoginPage() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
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
      setError(err instanceof ApiError && err.status === 401 ? "Email ose fjalëkalim i gabuar." : "Nuk u lidh me serverin.");
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-cream p-6">
      <form onSubmit={submit} className="flex w-full max-w-[420px] flex-col gap-5 rounded-[28px] bg-brand-paper p-10 shadow-sm">
        <img src="/brand/logo-disc.png" alt="Peshku i Pitë" className="mx-auto h-32 w-32 object-contain" />
        <h1 className="text-center font-display text-3xl font-extrabold">Hyrja e stafit</h1>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Email
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 rounded-xl border border-brand-line2 bg-brand-inset px-4 text-base font-normal outline-none focus:border-brand-teal"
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
            className="h-12 rounded-xl border border-brand-line2 bg-brand-inset px-4 text-base font-normal outline-none focus:border-brand-teal"
          />
        </label>
        {error && (
          <p role="alert" className="rounded-xl bg-brand-orange-tint px-4 py-3 text-sm font-semibold text-brand-orange-deep">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="h-14 rounded-2xl bg-brand-orange text-lg font-extrabold text-brand-ink disabled:opacity-60"
        >
          {busy ? "Po hyn…" : "Hyr"}
        </button>
        <p className="text-center text-sm text-brand-ink/70">
          Restorant i ri?{" "}
          <Link to="/signup" className="font-semibold underline">
            Hapeni në Tablio
          </Link>
        </p>
      </form>
    </div>
  );
}
