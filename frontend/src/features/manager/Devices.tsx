/* Devices: kitchen displays and table tablets paired with a one-time code, so they never log out
 * mid-shift. Hidden when the tenant has tablet pairing switched off. */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useFeature } from "../../lib/tenantConfig";
import { api } from "../../lib/api";
import { toDate } from "../../lib/time";
import { Card, ErrorNote, errMsg, inputCls } from "./ManagerBoard";
import type { Device, ManagerTable, PairingCode } from "./types";

const shortDate = (iso: string) =>
  toDate(iso).toLocaleString("sq-AL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function useList<T>(path: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => api.get<T[]>(path).then(setItems, (e) => setError(errMsg(e))), [path]);
  useEffect(() => void reload(), [reload]);
  return { items, error, setError, reload };
}

/* ------------------------------------------------------------------ devices */

export function Devices() {
  if (!useFeature("tablet_pairing")) return null;
  return <DeviceList />;
}

function DeviceList() {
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
      <h2 className="font-serif tracking-[-0.015em] text-xl font-medium">Pajisjet</h2>
      <ErrorNote text={error} />
      <Card title="Lidh një tablet">
        <p className="text-sm text-guest-muted">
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
          <button type="submit" className="h-12 rounded-xl bg-status-preparing px-6 font-semibold text-guest-ink">
            Merr kodin
          </button>
        </form>
        {code && (
          <div className="flex flex-col items-center gap-1 rounded-xl bg-guest-ink p-5 text-tablio-on" role="status">
            <span className="text-sm">Kodi i lidhjes · skadon {shortDate(code.expires_at)}</span>
            <span className="font-serif text-5xl font-medium tracking-[0.15em] tabular-nums">{code.code}</span>
          </div>
        )}
      </Card>
      <Card title={`Të lidhura (${active.length})`}>
        <ul className="flex flex-col">
          {active.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 border-t border-guest-line py-3 first:border-t-0">
              <span className="flex min-w-[180px] flex-1 flex-col">
                <span className="font-semibold">
                  {d.name || (d.kind === "kitchen" ? "Ekran kuzhine" : `Tablet i tavolinës ${tableNumber(d.table_id) ?? ""}`)}
                </span>
                <span className="text-sm text-guest-muted">
                  {d.kind === "kitchen" ? "Kuzhina" : `Tavolina ${tableNumber(d.table_id) ?? "?"}`} ·{" "}
                  {d.paired_at ? `lidhur ${shortDate(d.paired_at)}` : "pret kodin"}
                </span>
              </span>
              <button onClick={() => act(() => api.post<PairingCode>(`/devices/${d.id}/code`, {}), true)} className="h-11 rounded-xl bg-guest-chip px-4 font-semibold">
                Kod i ri
              </button>
              <button
                onClick={() => {
                  if (window.confirm("Ta shkëpus këtë pajisje? Do të duhet lidhur përsëri me kod."))
                    void act(() => api.del(`/devices/${d.id}`));
                }}
                className="h-11 rounded-xl bg-status-alert-tint px-4 font-semibold text-status-alert"
              >
                Shkëput
              </button>
            </li>
          ))}
          {active.length === 0 && <li className="text-sm italic text-guest-faint">Asnjë pajisje e lidhur me kod ende.</li>}
        </ul>
      </Card>
    </div>
  );
}
