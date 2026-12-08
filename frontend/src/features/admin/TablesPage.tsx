/* Tavolinat & QR: zones, tables, each table's QR card and guest link, printable QR sheets,
 * then the manager tools for the floor (waiter per table, pause ordering) and paired devices. */

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import { useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import { Devices } from "../manager/Devices";
import { Tables as WaiterTables } from "../manager/ManagerBoard";
import {
  Card,
  Empty,
  ErrorState,
  Field,
  NoAccess,
  Pill,
  Skeleton,
  TABLE_STATE,
  btn,
  download,
  errText,
  input,
  toast,
  useLiveReload,
  useLoad,
  useMe,
} from "../staff/kit";
import type { AdminTable, FloorTable, TabletSetup, Zone } from "../staff/types";
import { Page } from "./AdminShell";

type Layout = "a6" | "sheet";
type View = "list" | "plan" | "cards";
const VIEWS: [View, string][] = [
  ["list", "Lista"],
  ["plan", "Plani i zonave"],
  ["cards", "Kartat QR"],
];
/** "all", a zone id, or "none" (tables without a zone) */
type ZoneTab = string;

const origin = () => window.location.origin;
const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

/** Server messages of this page in Albanian (the rest go through errText). */
function tableErr(e: unknown): string {
  if (e instanceof ApiError) {
    const m = /^Table (\d+) already exists$/.exec(e.detail);
    if (m) return `Tavolina ${m[1]} ekziston tashmë – zgjidhni një numër tjetër.`;
    if (e.detail === "Zone not found") return "Zona nuk u gjet – ndoshta u fshi nga dikush tjetër.";
    if (e.detail === "Table not found") return "Tavolina nuk u gjet – ndoshta u fshi nga dikush tjetër.";
  }
  return errText(e);
}

async function act(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
  try {
    await fn();
    if (ok) toast(ok);
    return true;
  } catch (e) {
    toast(tableErr(e), "error");
    return false;
  }
}

/** A table's QR code as an object URL: the SVG needs the staff login, so it is fetched. */
function useQrSvg(tableId: string, number: number, key: string | undefined) {
  const [qr, setQr] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    setQr(null);
    setQrError(null);
    api
      .blob(`/tables/${tableId}/qr.svg?${qs({ base: origin() })}`)
      .then((b) => {
        if (!alive) return;
        made = URL.createObjectURL(b);
        setQr(made);
      })
      .catch((e) => alive && setQrError(tableErr(e)));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
    // The code changes with the number and the key
  }, [tableId, number, key, attempt]);
  return { qr, qrError, retry: () => setAttempt((n) => n + 1) };
}

export default function TablesPage() {
  const slug = useSlug();
  const tables = useLoad<AdminTable[]>("/tables/");
  const zones = useLoad<Zone[]>("/tables/zones");
  const links = useLoad<TabletSetup[]>("/tables/tablets");
  const floor = useLoad<FloorTable[]>("/waiter/floor"); // optional: live state pills
  const [tick, setTick] = useState(0);

  const { reload: rT } = tables;
  const { reload: rZ } = zones;
  const { reload: rL } = links;
  const { reload: rF } = floor;
  const reloadAll = useCallback(async () => {
    await Promise.all([rT(), rZ(), rL(), rF()]);
    setTick((t) => t + 1);
  }, [rT, rZ, rL, rF]);
  useLiveReload(() => void reloadAll(), (e) => /table|device|zone/.test(e.event ?? ""));

  const [tab, setTab] = useState<ZoneTab>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("a6");
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<View>("list");

  const allTables = tables.data ?? [];
  const zoneList = zones.data ?? [];
  const zoneName = (id: string | null) => zoneList.find((z) => z.id === id)?.name ?? "";
  const zoneLess = allTables.filter((t) => !t.zone_id || !zoneList.some((z) => z.id === t.zone_id));
  const visible = useMemo(
    () =>
      allTables.filter((t) =>
        tab === "all" ? true : tab === "none" ? !t.zone_id || !zoneList.some((z) => z.id === t.zone_id) : t.zone_id === tab,
      ),
    [allTables, zoneList, tab],
  );
  // A zone that disappeared (deleted here or elsewhere): back to every table
  useEffect(() => {
    if (tab !== "all" && tab !== "none" && zones.data && !zones.data.some((z) => z.id === tab)) setTab("all");
  }, [tab, zones.data]);

  const selected = allTables.find((t) => t.id === selectedId) ?? visible[0] ?? null;
  const stateOf = (id: string) => floor.data?.find((f) => f.id === id)?.state;

  const downloadAll = () => {
    const ids = tab === "all" ? "" : visible.map((t) => t.id).join(",");
    if (tab !== "all" && !ids) return toast("Kjo zonë s'ka tavolina.", "error");
    void act(() =>
      download(`/tables/qr.pdf?${qs({ base: origin(), layout, ...(ids ? { table_ids: ids } : {}) })}`, `${slug}-qr-${tab === "all" ? "te-gjitha" : "zona"}.pdf`),
    );
  };

  if (tables.forbidden) {
    return (
      <Page title="Tavolinat & kodet QR">
        <NoAccess what="menaxhimin e tavolinave" />
      </Page>
    );
  }

  const sub = tables.data
    ? `${allTables.length} tavolina në ${zoneList.length} ${zoneList.length === 1 ? "zonë" : "zona"} · çdo tavolinë ka kodin dhe lidhjen e vet`
    : "Çdo tavolinë ka kodin QR dhe lidhjen e vet";

  return (
    <Page
      title="Tavolinat & kodet QR"
      sub={sub}
      actions={
        <>
          <button onClick={() => setAdding((a) => !a)} className={`${btn.outline} h-11`} aria-expanded={adding}>
            + Tavolinë
          </button>
          <button onClick={downloadAll} disabled={!allTables.length} className={`${btn.primary} h-11`} title="PDF me kartat e tavolinave, me logon tuaj">
            Printo të gjitha QR
          </button>
        </>
      }
    >
      {adding && (
        <AddTable
          tables={allTables}
          zones={zoneList}
          defaultZone={tab !== "all" && tab !== "none" ? tab : ""}
          onClose={() => setAdding(false)}
          onAdded={async (t) => {
            setAdding(false);
            setSelectedId(t.id);
            await reloadAll();
          }}
        />
      )}

      <div role="radiogroup" aria-label="Pamja" className="flex gap-1 self-start rounded-xl bg-tablio-chip p-1">
        {VIEWS.map(([v, label]) => (
          <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)} className={`h-9 rounded-lg px-4 text-sm font-medium transition-colors ${view === v ? "bg-tablio-card shadow-sm" : "text-tablio-muted hover:text-tablio-ink"}`}>
            {label}
          </button>
        ))}
      </div>

      {tables.data === null ? (
        tables.error ? (
          <ErrorState text={tables.error} onRetry={() => void reloadAll()} />
        ) : (
          <Skeleton rows={4} />
        )
      ) : view === "plan" ? (
        <ZonePlan tables={allTables} zones={zoneList} onChanged={reloadAll} />
      ) : view === "cards" ? (
        <Card className="min-w-0">
          <ZoneTabs zones={zoneList} tables={allTables} zoneLess={zoneLess.length} tab={tab} setTab={setTab} onChanged={reloadAll} />
          <QrCards tables={visible} zones={zoneList} links={links.data ?? []} />
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Card className="min-w-0">
            <ZoneTabs
              zones={zoneList}
              tables={allTables}
              zoneLess={zoneLess.length}
              tab={tab}
              setTab={setTab}
              onChanged={reloadAll}
            />
            {zones.error && !zones.data && <p className="mb-3 text-sm text-status-alert">Zonat nuk u ngarkuan: {zones.error}</p>}
            {allTables.length === 0 ? (
              <Empty
                title="Ende pa tavolina"
                body="Shtoni tavolinat e sallës – secila merr kodin QR dhe lidhjen e vet për tabletin."
                action={
                  <button onClick={() => setAdding(true)} className={`${btn.dark} mt-2 h-11`}>
                    + Shto tavolinën e parë
                  </button>
                }
              />
            ) : visible.length === 0 ? (
              <Empty title="Kjo zonë s'ka tavolina" body="Zgjidhni një tavolinë dhe ndryshoni zonën e saj, ose shtoni një të re." />
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
                {visible.map((t) => {
                  const state = stateOf(t.id);
                  const on = selected?.id === t.id;
                  return (
                    <li key={t.id}>
                      <button
                        onClick={() => setSelectedId(t.id)}
                        aria-pressed={on}
                        aria-label={`Tavolina ${t.number}`}
                        className={`flex h-full w-full flex-col gap-1.5 rounded-xl border p-3.5 text-left transition-colors ${
                          on ? "border border-guest-ink bg-tablio-olive-tint" : "border-guest-line bg-tablio-card hover:border-guest-faint"
                        }`}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="font-serif tracking-[-0.015em] text-2xl font-medium leading-none">T{t.number}</span>
                          <span className="text-[13px] text-guest-muted">{t.seats} vende</span>
                        </span>
                        <span className="truncate font-mono text-xs text-guest-muted">
                          /{slug}/t/{t.number}
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {state && <Pill className={`${TABLE_STATE[state].pill} !py-0.5 !text-xs`}>{TABLE_STATE[state].label}</Pill>}
                          {tab === "all" && zoneName(t.zone_id) && <span className="text-xs text-guest-muted">{zoneName(t.zone_id)}</span>}
                          {t.ordering_paused && <Pill className="!py-0.5 !text-xs bg-status-preparing-tint text-status-preparing-deep">Pauzë</Pill>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {selected ? (
            <TableDetail
              key={selected.id}
              table={selected}
              tables={allTables}
              zones={zoneList}
              link={links.data?.find((l) => l.number === selected.number) ?? null}
              linkError={links.error}
              layout={layout}
              setLayout={setLayout}
              onChanged={reloadAll}
              onDeleted={async () => {
                setSelectedId(null);
                await reloadAll();
              }}
            />
          ) : (
            <Card>
              <p className="text-[15px] text-guest-muted">Zgjidhni një tavolinë për të parë kodin QR dhe lidhjen e saj.</p>
            </Card>
          )}
        </div>
      )}

      <section aria-label="Kamarierët & pauza" className="mt-4 flex flex-col gap-2">
        <WaiterTables tick={tick} />
      </section>

      <section aria-label="Pajisjet" className="mt-4 flex flex-col gap-2">
        <Devices />
      </section>
    </Page>
  );
}

/* ------------------------------------------------------------------ zone plan */

/** Every zone as a column; drag a table into another zone (or pick it under the number). */
export function ZonePlan({ tables, zones, onChanged }: { tables: AdminTable[]; zones: Zone[]; onChanged: () => Promise<void> }) {
  // Where a table was just dropped, shown at once until the reload arrives
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [over, setOver] = useState<string | null>(null);
  const [newZone, setNewZone] = useState("");
  useEffect(() => setMoved({}), [tables]);
  const zoneOf = (t: AdminTable) => moved[t.id] ?? (t.zone_id && zones.some((z) => z.id === t.zone_id) ? t.zone_id : "");
  const columns: { id: string; name: string }[] = [...zones.map((z) => ({ id: z.id, name: z.name })), { id: "", name: "Pa zonë" }];

  const move = async (t: AdminTable, zone: string) => {
    if (zoneOf(t) === zone) return;
    setMoved((m) => ({ ...m, [t.id]: zone }));
    const name = columns.find((c) => c.id === zone)?.name ?? "";
    if (!(await act(() => api.patch(`/tables/${t.id}`, { zone_id: zone }), `T${t.number} → ${name}`))) {
      setMoved((m) => {
        const { [t.id]: _drop, ...rest } = m;
        return rest;
      });
    }
    await onChanged();
  };

  const addZone = async (e: FormEvent) => {
    e.preventDefault();
    const clean = newZone.trim();
    if (!clean) return;
    if (await act(() => api.post("/tables/zones", { name: clean, sort_order: zones.length }), `Zona “${clean}” u shtua`)) {
      setNewZone("");
      await onChanged();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={addZone} className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[15px] text-tablio-muted">
          {zones.length ? "Tërhiqni një tavolinë në zonën tjetër, ose zgjidhni zonën poshtë numrit." : "Ende pa zona: shtoni p.sh. “Salla” dhe “Tarraca”, pastaj tërhiqni tavolinat."}
        </p>
        <input value={newZone} onChange={(e) => setNewZone(e.target.value)} maxLength={80} placeholder="Zonë e re, p.sh. Tarraca" aria-label="Emri i zonës së re" className={`${input} !w-56 flex-none`} />
        <button type="submit" disabled={!newZone.trim()} className={`${btn.dark} h-11`}>
          + Zonë
        </button>
      </form>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(260px,1fr))]" data-testid="zone-plan">
        {columns.map((col) => {
          const list = tables.filter((t) => zoneOf(t) === col.id).sort((a, b) => a.number - b.number);
          if (col.id === "" && !list.length && zones.length && over === null) return null;
          return (
            <section
              key={col.id || "none"}
              aria-label={`Zona ${col.name}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(col.id);
              }}
              onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const t = tables.find((x) => x.id === e.dataTransfer?.getData("text/plain"));
                if (t) void move(t, col.id);
              }}
              className={`flex min-h-[180px] animate-enter flex-col gap-3 rounded-[18px] border bg-tablio-card p-4 transition-colors ${
                over === col.id ? "border-tablio-olive bg-tablio-olive-tint/60" : "border-tablio-line/70"
              } ${col.id === "" ? "border-dashed" : ""}`}
            >
              <header className="flex items-baseline justify-between">
                <h3 className="font-serif text-lg font-medium tracking-[-0.015em]">{col.name}</h3>
                <span className="text-xs tabular-nums text-tablio-muted">
                  {list.length} tavolina · {list.reduce((n, t) => n + t.seats, 0)} vende
                </span>
              </header>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2">
                {list.map((t) => (
                  <li
                    key={t.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer?.setData("text/plain", t.id);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setOver(null)}
                    aria-label={`Tavolina ${t.number}`}
                    className="group flex cursor-grab flex-col items-center gap-1 rounded-xl border border-tablio-line bg-tablio-bg/60 px-2 pb-2 pt-3 transition-shadow hover:shadow-[0_4px_14px_rgb(var(--t-shadow)/.08)] active:cursor-grabbing"
                  >
                    <span className="font-serif text-2xl font-medium leading-none">{t.number}</span>
                    <span className="text-[11px] text-tablio-muted">{t.seats} vende</span>
                    <select
                      aria-label={`Zona e T${t.number}`}
                      value={zoneOf(t)}
                      onChange={(e) => void move(t, e.target.value)}
                      className="mt-1 h-7 w-full max-w-full truncate rounded-lg border border-transparent bg-transparent px-1 text-center text-[11px] text-tablio-muted hover:border-tablio-line focus:border-tablio-ink"
                    >
                      {columns.map((c) => (
                        <option key={c.id || "none"} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
                {!list.length && <li className="col-span-full py-6 text-center text-sm text-tablio-faint">Tërhiqni tavolinat këtu</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ QR card previews */

/** How each printed card looks: logo, name, the table's code, number and zone. */
function QrCards({ tables, zones, links }: { tables: AdminTable[]; zones: Zone[]; links: TabletSetup[] }) {
  const { config } = useTenant();
  if (!tables.length) return <Empty title="Kjo zonë s'ka tavolina" />;
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4" data-testid="qr-cards">
      {tables.map((t) => (
        <QrPreview key={t.id} table={t} zone={zones.find((z) => z.id === t.zone_id)?.name ?? ""} logo={config?.logo_url ?? ""} name={config?.name ?? ""} deviceKey={links.find((l) => l.number === t.number)?.device_key} />
      ))}
    </ul>
  );
}

function QrPreview({ table, zone, logo, name, deviceKey }: { table: AdminTable; zone: string; logo: string; name: string; deviceKey?: string }) {
  const { qr, qrError, retry } = useQrSvg(table.id, table.number, deviceKey);
  return (
    <li aria-label={`Karta e T${table.number}`} className="flex aspect-[105/148] animate-enter flex-col items-center rounded-[14px] border border-tablio-line bg-white px-4 pb-3 pt-5 text-center text-neutral-900 shadow-[0_1px_2px_rgb(var(--t-shadow)/.06)]">
      {logo && <img src={logo} alt="" className="h-9 w-9 rounded-full object-cover" />}
      <span className="mt-1.5 truncate font-serif text-[13px]">{name}</span>
      <span className="mt-2 flex aspect-square w-[62%] items-center justify-center rounded-lg border border-neutral-200 p-1.5">
        {qr ? (
          <img src={qr} alt={`QR i T${table.number}`} className="h-full w-full" />
        ) : qrError ? (
          <button onClick={retry} className="text-[11px] text-neutral-500 underline">
            Provo sërish
          </button>
        ) : (
          <span className="h-full w-full animate-pulse rounded bg-neutral-100" />
        )}
      </span>
      <span className="mt-2 text-[8px] tracking-[0.2em] text-neutral-500">TAVOLINA · TABLE</span>
      <span className="font-serif text-2xl leading-tight">{table.number}</span>
      {zone && <span className="text-[10px] text-neutral-500">{zone}</span>}
      <span className="mt-auto text-[8px] text-neutral-500">Skanoni për menynë · Scan to order</span>
    </li>
  );
}

/* ------------------------------------------------------------------ zones */

function ZoneTabs({
  zones,
  tables,
  zoneLess,
  tab,
  setTab,
  onChanged,
}: {
  zones: Zone[];
  tables: AdminTable[];
  zoneLess: number;
  tab: ZoneTab;
  setTab: (t: ZoneTab) => void;
  onChanged: () => Promise<void>;
}) {
  const [mode, setMode] = useState<null | "new" | "rename">(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const current = zones.find((z) => z.id === tab) ?? null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    setBusy(true);
    const ok =
      mode === "rename" && current
        ? await act(() => api.patch(`/tables/zones/${current.id}`, { name: clean }), "Zona u riemërtua")
        : await act(async () => {
            const z = await api.post<Zone>("/tables/zones", { name: clean, sort_order: zones.length });
            setTab(z.id);
          }, "Zona u shtua");
    setBusy(false);
    if (ok) {
      setMode(null);
      setName("");
      await onChanged();
    }
  };

  const remove = async () => {
    if (!current) return;
    const n = tables.filter((t) => t.zone_id === current.id).length;
    if (!window.confirm(`Ta fshij zonën "${current.name}"?${n ? ` ${n} tavolinat e saj mbeten, por pa zonë.` : ""}`)) return;
    if (await act(() => api.del(`/tables/zones/${current.id}`), "Zona u fshi")) {
      setTab("all");
      await onChanged();
    }
  };

  const tabCls = (on: boolean) =>
    `h-10 flex-none rounded-xl px-3.5 text-[15px] font-semibold ${on ? "bg-guest-ink text-tablio-on" : "border border-guest-line bg-tablio-card hover:bg-guest-bg"}`;

  return (
    <div className="mb-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Zonat">
        <button role="tab" aria-selected={tab === "all"} onClick={() => setTab("all")} className={tabCls(tab === "all")}>
          Të gjitha · {tables.length}
        </button>
        {zones.map((z) => (
          <button key={z.id} role="tab" aria-selected={tab === z.id} onClick={() => setTab(z.id)} className={tabCls(tab === z.id)}>
            {z.name} · {tables.filter((t) => t.zone_id === z.id).length}
          </button>
        ))}
        {zones.length > 0 && zoneLess > 0 && (
          <button role="tab" aria-selected={tab === "none"} onClick={() => setTab("none")} className={tabCls(tab === "none")}>
            Pa zonë · {zoneLess}
          </button>
        )}
        <button
          onClick={() => {
            setMode(mode === "new" ? null : "new");
            setName("");
          }}
          className={`${btn.ghost} h-10`}
        >
          + Zonë
        </button>
        {current && (
          <span className="ml-auto flex gap-1">
            <button
              onClick={() => {
                setMode("rename");
                setName(current.name);
              }}
              className={`${btn.ghost} h-10 text-sm`}
            >
              Riemërto
            </button>
            <button onClick={remove} className={`${btn.ghost} h-10 text-sm !text-status-alert`}>
              Fshij zonën
            </button>
          </span>
        )}
      </div>
      {mode && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2 rounded-xl bg-guest-bg p-3">
          <div className="min-w-[200px] flex-1">
            <Field label={mode === "new" ? "Emri i zonës së re" : `Emri i ri për "${current?.name}"`}>
              <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={input} placeholder="p.sh. Tarraca" />
            </Field>
          </div>
          <button type="submit" disabled={busy || !name.trim()} className={`${btn.dark} h-11`}>
            {mode === "new" ? "Shto zonën" : "Ruaj"}
          </button>
          <button type="button" onClick={() => setMode(null)} className={`${btn.ghost} h-11`}>
            Anulo
          </button>
        </form>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ new table */

function AddTable({
  tables,
  zones,
  defaultZone,
  onClose,
  onAdded,
}: {
  tables: AdminTable[];
  zones: Zone[];
  defaultZone: string;
  onClose: () => void;
  onAdded: (t: AdminTable) => Promise<void>;
}) {
  const next = tables.reduce((m, t) => Math.max(m, t.number), 0) + 1;
  const [number, setNumber] = useState(String(next));
  const [seats, setSeats] = useState("4");
  const [zone, setZone] = useState(defaultZone);
  const [busy, setBusy] = useState(false);
  const n = Number(number);
  const s = Number(seats);
  const valid = Number.isInteger(n) && n >= 1 && n <= 9999 && Number.isInteger(s) && s >= 1 && s <= 50;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    try {
      const created = await api.post<AdminTable>(`/tables/?${qs({ number: String(n), seats: String(s), ...(zone ? { zone_id: zone } : {}) })}`, {});
      toast(`Tavolina ${n} u shtua`);
      await onAdded(created);
    } catch (err) {
      toast(tableErr(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Tavolinë e re">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[120px_120px_minmax(0,1fr)_auto_auto] sm:items-end">
        <Field label="Numri">
          <input type="number" min={1} max={9999} value={number} onChange={(e) => setNumber(e.target.value)} className={input} />
        </Field>
        <Field label="Vende">
          <input type="number" min={1} max={50} value={seats} onChange={(e) => setSeats(e.target.value)} className={input} />
        </Field>
        <Field label="Zona">
          <select value={zone} onChange={(e) => setZone(e.target.value)} className={input}>
            <option value="">Pa zonë</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" disabled={busy || !valid} className={`${btn.dark} h-11`}>
          Shto tavolinën
        </button>
        <button type="button" onClick={onClose} className={`${btn.ghost} h-11`}>
          Anulo
        </button>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------------ selected table */

function TableDetail({
  table,
  tables,
  zones,
  link,
  linkError,
  layout,
  setLayout,
  onChanged,
  onDeleted,
}: {
  table: AdminTable;
  tables: AdminTable[];
  zones: Zone[];
  link: TabletSetup | null;
  linkError: string | null;
  layout: Layout;
  setLayout: (l: Layout) => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const slug = useSlug();
  const me = useMe();
  const zone = zones.find((z) => z.id === table.zone_id);
  const url = link ? `${origin()}${link.tablet_path}` : "";

  const { qr, qrError, retry } = useQrSvg(table.id, table.number, link?.device_key);

  // Edit
  const [number, setNumber] = useState(String(table.number));
  const [seats, setSeats] = useState(String(table.seats));
  const [zoneId, setZoneId] = useState(table.zone_id ?? "");
  useEffect(() => {
    setNumber(String(table.number));
    setSeats(String(table.seats));
    setZoneId(table.zone_id ?? "");
  }, [table.number, table.seats, table.zone_id]);
  const [busy, setBusy] = useState(false);
  const changes: Record<string, unknown> = {};
  if (Number(number) !== table.number) changes.number = Number(number);
  if (Number(seats) !== table.seats) changes.seats = Number(seats);
  if (zoneId !== (table.zone_id ?? "")) changes.zone_id = zoneId;
  const validNum = Number.isInteger(Number(number)) && Number(number) >= 1 && Number(number) <= 9999;
  const validSeats = Number.isInteger(Number(seats)) && Number(seats) >= 1 && Number(seats) <= 50;
  const dirty = Object.keys(changes).length > 0;

  const run = async (fn: () => Promise<unknown>, ok: string, after = onChanged) => {
    setBusy(true);
    const done = await act(fn, ok);
    setBusy(false);
    if (done) await after();
  };

  const save = () => {
    if ("number" in changes && !window.confirm(`Numri ndryshon në ${number}: kartat QR të printuara për T${table.number} duhen printuar sërish. Vazhdo?`)) return;
    void run(() => api.patch(`/tables/${table.id}`, changes), "U ruajt");
  };
  const rotate = () => {
    if (!window.confirm(`Ndrysho çelësin e T${table.number}? Kodi QR i printuar dhe tableti i kësaj tavoline NUK do të punojnë më – duhet printuar karta e re dhe hapur lidhja e re në tablet.`)) return;
    void run(() => api.post(`/tables/${table.id}/rotate-key`, {}), "Çelësi u ndryshua – printoni kartën e re");
  };
  const remove = () => {
    if (!window.confirm(`Ta fshij tavolinën ${table.number}? Kodi i saj QR nuk do të punojë më.`)) return;
    void run(() => api.del(`/tables/${table.id}`), `Tavolina ${table.number} u fshi`, onDeleted);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("U kopjua");
    } catch {
      toast("Nuk u kopjua – zgjidheni lidhjen dhe kopjojeni me dorë.", "error");
    }
  };

  const taken = "number" in changes && tables.some((t) => t.id !== table.id && t.number === Number(number));

  return (
    <Card title={`Tavolina ${table.number}${zone ? ` · ${zone.name}` : ""}`} className="flex flex-col gap-4 lg:sticky lg:top-4">
      {/* QR card as printed */}
      <div className="mx-auto flex w-full max-w-[280px] flex-col items-center gap-2 rounded-xl border border-guest-line p-5 text-center shadow-sm">
        <span className="font-semibold">{me?.restaurant.name}</span>
        <div className="flex h-[150px] w-[150px] items-center justify-center">
          {qr ? (
            <img src={qr} alt={`Kodi QR i tavolinës ${table.number}`} className="h-full w-full" />
          ) : qrError ? (
            <span className="flex flex-col items-center gap-2 text-sm text-status-alert">
              {qrError}
              <button onClick={() => retry()} className={`${btn.outline} h-9 text-sm`}>
                Provo sërish
              </button>
            </span>
          ) : (
            <span className="h-full w-full animate-pulse rounded-xl bg-guest-chip" aria-label="Po ngarkohet kodi QR" />
          )}
        </div>
        <span className="font-serif tracking-[-0.015em] text-2xl font-medium">Tavolina {table.number}</span>
        <span className="text-xs text-guest-muted">Skanoni për menynë dhe porositni nga telefoni</span>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Lidhja</span>
        <div className="flex gap-2">
          <input
            readOnly
            value={url || (linkError ? "Lidhja nuk u ngarkua" : "…")}
            aria-label="Lidhja e tavolinës"
            onFocus={(e) => e.target.select()}
            className={`${input} min-w-0 flex-1 font-mono text-sm`}
          />
          <button onClick={copy} disabled={!url} className={`${btn.outline} h-11`}>
            Kopjo
          </button>
        </div>
        <span className="text-xs text-guest-muted">
          Hapeni një herë në tabletin e tavolinës – ose skanoni kodin me telefon. Adresa: /{slug}/t/{table.number}
        </span>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-semibold">Formati i printimit</legend>
        {(
          [
            ["a6", "Kartë tavoline A6 (si më sipër)"],
            ["sheet", "Ngjitëse, 6 në një fletë A4"],
          ] as const
        ).map(([v, label]) => (
          <label
            key={v}
            className={`flex h-12 cursor-pointer items-center gap-3 rounded-xl border px-3.5 text-[15px] font-semibold ${
              layout === v ? "border border-guest-ink bg-tablio-olive-tint" : "border-guest-line"
            }`}
          >
            <input type="radio" name="qr-layout" value={v} checked={layout === v} onChange={() => setLayout(v)} className="h-4 w-4 accent-guest-ink" />
            {label}
          </label>
        ))}
      </fieldset>

      <button
        onClick={() =>
          void act(() => download(`/tables/qr.pdf?${qs({ base: origin(), layout, table_ids: table.id })}`, `${slug}-qr-${table.number}.pdf`))
        }
        className={`${btn.dark} h-12`}
      >
        Shkarko kartën e T{table.number}
      </button>

      <div className="flex flex-col gap-3 border-t border-guest-line pt-4">
        <span className="text-sm font-semibold">Ndrysho tavolinën</span>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Numri">
            <input type="number" min={1} max={9999} value={number} onChange={(e) => setNumber(e.target.value)} className={input} />
          </Field>
          <Field label="Vende">
            <input type="number" min={1} max={50} value={seats} onChange={(e) => setSeats(e.target.value)} className={input} />
          </Field>
        </div>
        <Field label="Zona">
          <select value={zoneId} onChange={(e) => setZoneId(e.target.value)} className={input}>
            <option value="">Pa zonë</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </Field>
        {taken && <span className="text-sm text-status-alert">Tavolina {number} ekziston tashmë.</span>}
        {dirty && (
          <div className="flex gap-2">
            <button onClick={save} disabled={busy || !validNum || !validSeats || taken} className={`${btn.dark} h-11 flex-1`}>
              Ruaj ndryshimet
            </button>
            <button
              onClick={() => {
                setNumber(String(table.number));
                setSeats(String(table.seats));
                setZoneId(table.zone_id ?? "");
              }}
              className={`${btn.ghost} h-11`}
            >
              Anulo
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-guest-line pt-4">
        <button onClick={rotate} disabled={busy} className={`${btn.outline} h-11 flex-1`}>
          Ndrysho çelësin
        </button>
        <button onClick={remove} disabled={busy} className={`${btn.danger} h-11 flex-1`}>
          Fshij tavolinën
        </button>
        <p className="w-full text-xs text-guest-muted">
          Një tavolinë me porosi në histori ose me tablet të lidhur nuk fshihet – shkëputni tabletin te “Pajisjet”.
        </p>
      </div>
    </Card>
  );
}
