/* Invites (people join with a link) and devices (kitchen displays and table tablets paired with a
 * one-time code, so they never log out mid-shift). */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { toDate } from "../../lib/time";
import { Card, ErrorNote, ROLE_LABEL, assignableRoles, errMsg, inputCls } from "./ManagerBoard";
import type { Device, Invite, ManagerTable, PairingCode, StaffRole } from "./types";

const shortDate = (iso: string) =>
  toDate(iso).toLocaleString("sq-AL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function useList<T>(path: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => api.get<T[]>(path).then(setItems, (e) => setError(errMsg(e))), [path]);
  useEffect(() => void reload(), [reload]);
  return { items, error, setError, reload };
}

/* ------------------------------------------------------------------ invites */

export function Invites() {
  const { items, error, setError, reload } = useList<Invite>("/invites/");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("waiter");
  const [link, setLink] = useState<Invite | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setLink(await api.post<Invite>("/invites/", { email: email.trim(), role }));
      setEmail("");
      await reload();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <Card title="Fto me lidhje">
      <p className="text-sm text-brand-muted2">
        Për dikë që ka tashmë llogari (p.sh. punon edhe në një restorant tjetër), ose që do ta zgjedhë vetë fjalëkalimin.
        Lidhja vlen 7 ditë dhe përdoret një herë.
      </p>
      <ErrorNote text={error} />
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_160px_auto]">
        <input required type="email" placeholder="Email" aria-label="Email i ftesës" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
        <select aria-label="Roli i ftesës" value={role} onChange={(e) => setRole(e.target.value as StaffRole)} className={inputCls}>
          {assignableRoles().map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <button type="submit" className="h-12 rounded-xl bg-brand-ink px-6 font-extrabold text-brand-paper">
          Krijo lidhjen
        </button>
      </form>
      {link?.url && (
        <div className="flex flex-col gap-2 rounded-xl bg-brand-teal-tint p-3 text-sm">
          <span className="font-semibold">Dërgojani këtë lidhje {link.email}:</span>
          <code className="break-all rounded-lg bg-brand-paper px-3 py-2">{link.url}</code>
          <button onClick={() => void navigator.clipboard?.writeText(link.url!)} className="h-10 self-start rounded-lg bg-brand-paper px-4 font-semibold">
            Kopjo
          </button>
        </div>
      )}
      {(items ?? []).length > 0 && (
        <ul className="flex flex-col">
          {(items ?? []).map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 border-t border-brand-hair py-2 first:border-t-0">
              <span className="flex-1 font-semibold">{i.email}</span>
              <span className="rounded-full bg-brand-chip px-3 py-1 text-sm font-bold">{ROLE_LABEL[i.role] ?? i.role}</span>
              <span className="text-sm text-brand-muted2">skadon {shortDate(i.expires_at)}</span>
              {assignableRoles().includes(i.role) && (
                <button
                  onClick={() => api.del(`/invites/${i.id}`).then(reload, (e) => setError(errMsg(e)))}
                  className="h-10 rounded-lg bg-brand-orange-tint px-3 text-sm font-semibold text-brand-orange-deep"
                >
                  Tërhiq
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ devices */

export function Devices() {
  const { items: devices, error, setError, reload } = useList<Device>("/devices/");
  const { items: tables } = useList<ManagerTable>("/manager/tables");
  const [kind, setKind] = useState<"kitchen" | "table">("kitchen");
  const [tableId, setTableId] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState<PairingCode | null>(null);
  const tableNumber = (id: string | null) => (tables ?? []).find((t) => t.id === id)?.number;

  const act = async (fn: () => Promise<PairingCode | unknown>, showsCode = false) => {
    setError(null);
    try {
      const res = await fn();
      if (showsCode) setCode(res as PairingCode);
      await reload();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const body = kind === "table" ? { kind, name, table_id: tableId } : { kind, name };
    void act(() => api.post<PairingCode>("/devices/", body), true);
    setName("");
  };

  const active = (devices ?? []).filter((d) => !d.revoked_at);

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-4">
      <h1 className="font-display text-3xl font-extrabold">Pajisjet</h1>
      <ErrorNote text={error} />
      <Card title="Lidh një tablet">
        <p className="text-sm text-brand-muted2">
          Ekrani i kuzhinës mbetet i kyçur gjithë kohën (pa fjalëkalim). Tableti i tavolinës merr çelësin e tavolinës. Në
          tablet hapni <b>/{location.pathname.split("/")[1]}/pair</b> dhe shkruani kodin – vlen 10 minuta.
        </p>
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-[180px_1fr_1fr_auto]">
          <select aria-label="Lloji" value={kind} onChange={(e) => setKind(e.target.value as "kitchen" | "table")} className={inputCls}>
            <option value="kitchen">Ekran kuzhine</option>
            <option value="table">Tablet tavoline</option>
          </select>
          {kind === "table" ? (
            <select required aria-label="Tavolina" value={tableId} onChange={(e) => setTableId(e.target.value)} className={inputCls}>
              <option value="">Zgjidh tavolinën…</option>
              {(tables ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  Tavolina {t.number}
                </option>
              ))}
            </select>
          ) : (
            <span />
          )}
          <input placeholder="Emri (p.sh. Kuzhina 1)" aria-label="Emri i pajisjes" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          <button type="submit" className="h-12 rounded-xl bg-brand-orange px-6 font-extrabold text-brand-ink">
            Merr kodin
          </button>
        </form>
        {code && (
          <div className="flex flex-col items-center gap-1 rounded-2xl bg-brand-ink p-5 text-brand-paper" role="status">
            <span className="text-sm">Kodi i lidhjes · skadon {shortDate(code.expires_at)}</span>
            <span className="font-display text-5xl font-extrabold tracking-[0.15em] tabular-nums">{code.code}</span>
          </div>
        )}
      </Card>
      <Card title={`Të lidhura (${active.length})`}>
        <ul className="flex flex-col">
          {active.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 border-t border-brand-hair py-3 first:border-t-0">
              <span className="flex min-w-[180px] flex-1 flex-col">
                <span className="font-bold">
                  {d.name || (d.kind === "kitchen" ? "Ekran kuzhine" : `Tablet i tavolinës ${tableNumber(d.table_id) ?? ""}`)}
                </span>
                <span className="text-sm text-brand-muted2">
                  {d.kind === "kitchen" ? "Kuzhina" : `Tavolina ${tableNumber(d.table_id) ?? "?"}`} ·{" "}
                  {d.paired_at ? `lidhur ${shortDate(d.paired_at)}` : "pret kodin"}
                </span>
              </span>
              <button onClick={() => act(() => api.post<PairingCode>(`/devices/${d.id}/code`, {}), true)} className="h-11 rounded-xl bg-brand-chip px-4 font-semibold">
                Kod i ri
              </button>
              <button
                onClick={() => {
                  if (window.confirm("Ta shkëpus këtë pajisje? Do të duhet lidhur përsëri me kod."))
                    void act(() => api.del(`/devices/${d.id}`));
                }}
                className="h-11 rounded-xl bg-brand-orange-tint px-4 font-semibold text-brand-orange-deep"
              >
                Shkëput
              </button>
            </li>
          ))}
          {active.length === 0 && <li className="text-sm italic text-brand-faint">Asnjë pajisje e lidhur me kod ende.</li>}
        </ul>
      </Card>
    </div>
  );
}
