/* /:slug/pair – pair a kitchen display or table tablet with the code from the manager board.
 * Kitchen: stores a long-lived device token, never logs out mid-shift. Table: opens the table's link. */

import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api, logout, storeTokens } from "../lib/api";
import { tenantPath, useSlug } from "../lib/tenant";
import { TablioCard, TablioError, tablioButton, tablioInput } from "../features/platform/TablioCard";

interface PairResult {
  kind: "kitchen" | "table";
  restaurant_slug: string;
  device_token?: string;
  tablet_path?: string;
}

export default function PairPage() {
  const slug = useSlug();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<PairResult>("/devices/pair", { restaurant: slug, code: code.trim() });
      if (res.kind === "kitchen" && res.device_token) {
        logout();
        storeTokens(res.device_token); // no refresh token: it is long-lived and revocable
        navigate(tenantPath(res.restaurant_slug, "kitchen"), { replace: true });
      } else if (res.tablet_path) {
        navigate(res.tablet_path, { replace: true }); // the tablet remembers the key from the link
      }
    } catch (err) {
      setError(err instanceof ApiError && err.status === 400 ? "Kodi është i gabuar ose ka skaduar." : "Nuk u lidh me serverin.");
      setBusy(false);
    }
  };

  return (
    <TablioCard title="Lidh këtë tablet" subtitle="Shkruani kodin 8-shkronjësh nga paneli i menaxherit → Pajisjet.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <input
          required
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          aria-label="Kodi i lidhjes"
          placeholder="ABCD-EFGH"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          className={`${tablioInput} h-16 text-center font-display text-3xl font-extrabold tracking-[0.2em]`}
        />
        <TablioError text={error} />
        <button type="submit" disabled={busy || code.replace(/[^A-Z0-9]/g, "").length < 8} className={tablioButton}>
          {busy ? "Po lidhet…" : "Lidh"}
        </button>
      </form>
    </TablioCard>
  );
}
