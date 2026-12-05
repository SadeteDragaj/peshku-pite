/* /invite/:token – join a restaurant from an invite link (new person, or someone who already works elsewhere). */

import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError, api, storeTokens } from "../lib/api";
import { tenantPath } from "../lib/tenant";
import { HOME_BY_ROLE } from "../features/staff/StaffShell";
import { TablioCard, TablioError, tablioButton, tablioInput } from "../features/platform/TablioCard";

interface Preview {
  restaurant_name: string;
  restaurant_slug: string;
  email: string;
  role: string;
  has_account: boolean;
}

const ROLE = { owner: "pronar", manager: "menaxher", waiter: "kamarier", kitchen: "kuzhinë" } as Record<string, string>;

export default function InvitePage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [gone, setGone] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Preview>(`/invites/token/${encodeURIComponent(token)}`).then(setPreview, () => setGone(true));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ access_token: string; refresh_token: string; role: string; restaurant_slug: string }>(
        `/invites/token/${encodeURIComponent(token)}/accept`,
        { password, full_name: name.trim() },
      );
      storeTokens(res.access_token, res.refresh_token);
      navigate(tenantPath(res.restaurant_slug, HOME_BY_ROLE[res.role] ?? ""), { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Fjalëkalimi nuk është i saktë për këtë llogari."
          : err instanceof ApiError
            ? err.detail
            : "Nuk u lidh me serverin.",
      );
      setBusy(false);
    }
  };

  if (gone) {
    return <TablioCard title="Ftesa nuk vlen" subtitle="Lidhja ka skaduar, është përdorur, ose është tërhequr. Kërkoni një të re." >{null}</TablioCard>;
  }
  if (!preview) return <TablioCard title="Po ngarkohet…">{null}</TablioCard>;

  return (
    <TablioCard
      title={`Bashkohu me ${preview.restaurant_name}`}
      subtitle={
        <>
          Si <b>{ROLE[preview.role] ?? preview.role}</b>, me {preview.email}.
          {preview.has_account && " Keni tashmë llogari – hyni me fjalëkalimin tuaj."}
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        {!preview.has_account && (
          <label className="flex flex-col gap-1.5 text-sm font-semibold">
            Emri juaj
            <input required value={name} onChange={(e) => setName(e.target.value)} className={tablioInput} />
          </label>
        )}
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {preview.has_account ? "Fjalëkalimi" : "Zgjidhni fjalëkalimin (min. 8)"}
          <input
            required
            minLength={8}
            type="password"
            autoComplete={preview.has_account ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={tablioInput}
          />
        </label>
        <TablioError text={error} />
        <button type="submit" disabled={busy} className={tablioButton}>
          {busy ? "Po bashkohet…" : "Bashkohu"}
        </button>
      </form>
    </TablioCard>
  );
}
