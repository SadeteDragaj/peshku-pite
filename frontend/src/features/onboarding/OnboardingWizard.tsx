/* /:slug/onboarding – steps 3–7 for the new owner: branding → first categories & dishes →
 * tables & zones → print QR codes → go live. Each step uses the regular owner endpoints; the
 * server remembers the step, so the owner can leave and come back. Guests can't order until
 * "Hap restorantin". */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";
import { api } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { AccentPicker, FontPicker, SWATCHES } from "../admin/BrandingPage";
import { Card, Field, ImageField, Skeleton, StaffToast, attempt, btn, download, errText, input, money, toast, useMe } from "../staff/kit";
import { AA, buttonContrast } from "../tablet/theme";
import { DEFAULT_FONT } from "../tablet/fonts";
import { WizardFrame } from "./shared";

export interface OnboardingStatus {
  step: number;
  live: boolean;
  live_at: string | null;
  trial_ends_at: string | null;
  checklist: { branding: boolean; categories: number; items: number; zones: number; tables: number; qr_downloaded: boolean };
  can_go_live: boolean;
  missing: string[];
}

interface Category {
  id: string;
  name: string;
}
interface Item {
  id: string;
  name: string;
  price: number;
  category_id: string;
}
interface TableRow {
  id: string;
  number: number;
  seats: number;
  zone_id: string | null;
}
interface ZoneRow {
  id: string;
  name: string;
}

const CATEGORY_IDEAS = ["Mëngjes", "Sallata", "Pica", "Zgara", "Peshk", "Ëmbëlsira", "Pije"];

export default function OnboardingWizard() {
  const me = useMe();
  const slug = useSlug();
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [step, setStep] = useState(3);
  const [failed, setFailed] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      api.get<OnboardingStatus>("/onboarding/status").then((s) => {
        setStatus(s);
        return s;
      }),
    [],
  );

  useEffect(() => {
    refresh().then(
      (s) => setStep(Math.min(7, Math.max(3, s.step))),
      (e) => setFailed(errText(e)),
    );
  }, [refresh]);

  const go = (n: number, extra: Record<string, unknown> = {}) => {
    setStep(n);
    window.scrollTo?.(0, 0);
    api.put<OnboardingStatus>("/onboarding/step", { step: n, ...extra }).then(setStatus, () => {});
  };

  if (me && me.role !== "owner") return <Navigate to={tenantPath(slug, "admin")} replace />;
  if (failed)
    return (
      <WizardFrame step={step} title="Nuk u ngarkua">
        <p role="alert">{failed}</p>
      </WizardFrame>
    );
  if (!status || !me)
    return (
      <WizardFrame step={step} title="Po ngarkohet…">
        <Skeleton rows={4} />
      </WizardFrame>
    );

  const name = me.restaurant.name;
  return (
    <>
      {status.live ? (
        <LiveDone slug={slug} name={name} />
      ) : step === 3 ? (
        <BrandingStep name={name} onNext={() => go(4)} />
      ) : step === 4 ? (
        <MenuStep onBack={() => go(3)} onNext={() => go(5)} />
      ) : step === 5 ? (
        <TablesStep onBack={() => go(4)} onNext={() => go(6)} />
      ) : step === 6 ? (
        <QrStep slug={slug} name={name} onBack={() => go(5)} onDownloaded={() => api.put<OnboardingStatus>("/onboarding/step", { step: 6, qr_downloaded: true }).then(setStatus, () => {})} onNext={() => go(7)} />
      ) : (
        <GoLiveStep
          status={status}
          onBack={() => go(6)}
          onJump={go}
          onLive={async () => {
            const ok = await attempt(async () => setStatus(await api.post<OnboardingStatus>("/onboarding/go-live", {})));
            if (ok) toast("Restoranti është live!");
          }}
        />
      )}
      <StaffToast />
    </>
  );
}

/* ------------------------------------------------------------------ shared bits */

function Nav({ onBack, onNext, next = "Vazhdo", disabled, hint, skip }: { onBack?: () => void; onNext: () => void; next?: string; disabled?: boolean; hint?: string; skip?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {onBack && (
        <button type="button" className={`${btn.outline} h-12`} onClick={onBack}>
          Prapa
        </button>
      )}
      <button type="button" className={`${btn.primary} h-12 px-6`} disabled={disabled} onClick={onNext}>
        {next}
      </button>
      {skip && (
        <button type="button" className={`${btn.ghost} h-12`} onClick={skip}>
          Më vonë
        </button>
      )}
      {hint && <span className="text-sm text-guest-muted">{hint}</span>}
    </div>
  );
}

function Later({ to, children }: { to: string; children: ReactNode }) {
  const slug = useSlug();
  return (
    <p className="text-sm text-guest-muted">
      {children}{" "}
      <Link to={tenantPath(slug, to)} className="font-semibold underline">
        Hape në panel
      </Link>
    </p>
  );
}

/* ------------------------------------------------------------------ 3 · branding */

function BrandingStep({ name, onNext }: { name: string; onNext: () => void }) {
  const [logo, setLogo] = useState("");
  const [accent, setAccent] = useState<string>(SWATCHES[0]);
  const [font, setFont] = useState<string>(DEFAULT_FONT);
  const [busy, setBusy] = useState(false);
  const valid = /^#[0-9a-fA-F]{6}$/.test(accent) && buttonContrast(accent) >= AA;

  const save = async () => {
    setBusy(true);
    const ok = await attempt(() => api.put("/restaurant/branding", { accent: accent.toUpperCase(), font, ...(logo ? { logo_url: logo } : {}) }));
    setBusy(false);
    if (ok) onNext();
  };

  return (
    <WizardFrame step={3} title="Pamja e markës" sub={`Logoja, ngjyra dhe shkronjat që shohin mysafirët e ${name}.`}>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Logoja">
          <ImageField label="Logoja" kind="logo" value={logo} onChange={setLogo} hint="PNG me sfond transparent duket më mirë." previewClass="h-24 w-24 rounded-2xl object-contain" />
        </Card>
        <Card title="Ngjyra">
          <AccentPicker value={accent} onChange={setAccent} />
        </Card>
        <Card title="Shkronjat e titujve" className="md:col-span-2">
          <FontPicker value={font} sample={name} onChange={setFont} />
        </Card>
      </div>
      <Nav onNext={save} next={busy ? "Po ruhet…" : "Ruaj dhe vazhdo"} disabled={busy || !valid} skip={onNext} />
    </WizardFrame>
  );
}

/* ------------------------------------------------------------------ 4 · menu */

function MenuStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [cats, setCats] = useState<Category[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [newCat, setNewCat] = useState("");
  const [draft, setDraft] = useState({ category_id: "", name: "", price: "" });

  const load = useCallback(async () => {
    const [c, i] = await Promise.all([api.get<Category[]>("/menu/categories"), api.get<Item[]>("/menu/items")]);
    setCats(c);
    setItems(i);
    setDraft((d) => ({ ...d, category_id: d.category_id || c[0]?.id || "" }));
  }, []);
  useEffect(() => {
    load().catch((e) => toast(errText(e), "error"));
  }, [load]);

  const addCategory = async (label: string) => {
    const text = label.trim();
    if (!text || cats?.some((c) => c.name.toLowerCase() === text.toLowerCase())) return;
    if (await attempt(() => api.post("/menu/categories", { name: text, sort_order: cats?.length ?? 0 }))) {
      setNewCat("");
      await load();
    }
  };

  const price = Number(draft.price.replace(",", "."));
  const canAdd = !!draft.category_id && draft.name.trim().length > 0 && price > 0;
  const addItem = async () => {
    if (!canAdd) return;
    const ok = await attempt(() => api.post("/menu/items", { category_id: draft.category_id, name: draft.name.trim(), price }));
    if (ok) {
      setDraft({ ...draft, name: "", price: "" });
      await load();
    }
  };

  if (!cats)
    return (
      <WizardFrame step={4} title="Menyja">
        <Skeleton rows={3} />
      </WizardFrame>
    );
  return (
    <WizardFrame step={4} title="Kategoritë dhe pjatat e para" sub="Mjaftojnë disa pjata për të nisur – menynë e plotë, fotot dhe alergjenët i shtoni më vonë.">
      <Card title="Kategoritë">
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => (
            <span key={c.id} className="rounded-full bg-guest-ink px-4 py-2 text-sm font-semibold text-white">
              {c.name}
            </span>
          ))}
          {CATEGORY_IDEAS.filter((idea) => !cats.some((c) => c.name === idea)).map((idea) => (
            <button key={idea} type="button" className="rounded-full border border-dashed border-guest-line px-4 py-2 text-sm font-semibold text-guest-muted hover:border-guest-ink hover:text-guest-ink" onClick={() => addCategory(idea)}>
              + {idea}
            </button>
          ))}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addCategory(newCat);
          }}
        >
          <input className={input} aria-label="Kategori e re" placeholder="Kategori tjetër…" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
          <button type="submit" className={`${btn.outline} h-11`} disabled={!newCat.trim()}>
            Shto
          </button>
        </form>
      </Card>

      <Card title="Pjatat">
        {cats.length === 0 ? (
          <p className="text-guest-muted">Shtoni së pari një kategori.</p>
        ) : (
          <form
            className="grid gap-3 sm:grid-cols-[1fr_1.4fr_120px_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void addItem();
            }}
          >
            <Field label="Kategoria">
              <select className={input} value={draft.category_id} onChange={(e) => setDraft({ ...draft, category_id: e.target.value })}>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Emri i pjatës">
              <input className={input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label="Çmimi">
              <input className={input} inputMode="decimal" placeholder="0,00" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
            </Field>
            <button type="submit" className={`${btn.dark} h-11`} disabled={!canAdd}>
              Shto pjatën
            </button>
          </form>
        )}
        {items.length > 0 && (
          <ul className="mt-4 divide-y divide-guest-line" aria-label="Pjatat e shtuara">
            {items.map((i) => (
              <li key={i.id} className="flex items-center justify-between py-2.5">
                <span>
                  <span className="font-semibold">{i.name}</span> <span className="text-sm text-guest-muted">· {cats.find((c) => c.id === i.category_id)?.name}</span>
                </span>
                <span className="tabular-nums font-semibold">{money(i.price)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Later to="admin/menu">Fotot, përshkrimet, alergjenët dhe opsionet:</Later>
      <Nav onBack={onBack} onNext={onNext} disabled={items.length === 0} hint={items.length === 0 ? "Shtoni të paktën një pjatë." : undefined} />
    </WizardFrame>
  );
}

/* ------------------------------------------------------------------ 5 · tables */

function TablesStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [tables, setTables] = useState<TableRow[] | null>(null);
  const [zones, setZones] = useState<ZoneRow[]>([]);
  const [zoneName, setZoneName] = useState("");
  const [form, setForm] = useState({ count: "10", seats: "4", zone_id: "" });

  const load = useCallback(async () => {
    const [t, z] = await Promise.all([api.get<TableRow[]>("/tables/"), api.get<ZoneRow[]>("/tables/zones")]);
    setTables(t);
    setZones(z);
  }, []);
  useEffect(() => {
    load().catch((e) => toast(errText(e), "error"));
  }, [load]);

  const next = (tables ?? []).reduce((m, t) => Math.max(m, t.number), 0) + 1;
  const count = Number(form.count);
  const seats = Number(form.seats);
  const valid = Number.isInteger(count) && count >= 1 && count <= 200 && Number.isInteger(seats) && seats >= 1 && seats <= 50;

  const addZone = async () => {
    if (!zoneName.trim()) return;
    if (await attempt(() => api.post("/tables/zones", { name: zoneName.trim(), sort_order: zones.length }))) {
      setZoneName("");
      await load();
    }
  };
  const addTables = async () => {
    if (!valid) return;
    const ok = await attempt(
      () => api.post("/tables/bulk", { from_number: next, count, seats, zone_id: form.zone_id || null }),
      `U shtuan ${count} tavolina`,
    );
    if (ok) await load();
  };

  if (!tables)
    return (
      <WizardFrame step={5} title="Tavolinat">
        <Skeleton rows={3} />
      </WizardFrame>
    );
  return (
    <WizardFrame step={5} title="Tavolinat dhe zonat" sub="Çdo tavolinë merr numrin, kodin QR dhe lidhjen e vet.">
      <Card title="Zonat (opsionale)">
        <div className="flex flex-wrap gap-2">
          {zones.map((z) => (
            <span key={z.id} className="rounded-full bg-guest-ink px-4 py-2 text-sm font-semibold text-white">
              {z.name} · {tables.filter((t) => t.zone_id === z.id).length}
            </span>
          ))}
          {zones.length === 0 && <span className="text-guest-muted">P.sh. Salla, Tarraca, Bari.</span>}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addZone();
          }}
        >
          <input className={input} aria-label="Emri i zonës" placeholder="Emri i zonës…" value={zoneName} onChange={(e) => setZoneName(e.target.value)} />
          <button type="submit" className={`${btn.outline} h-11`} disabled={!zoneName.trim()}>
            Shto zonën
          </button>
        </form>
      </Card>

      <Card title="Shto tavolina">
        <form
          className="grid gap-3 sm:grid-cols-[120px_120px_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void addTables();
          }}
        >
          <Field label="Sa tavolina">
            <input className={input} inputMode="numeric" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} />
          </Field>
          <Field label="Vende secila">
            <input className={input} inputMode="numeric" value={form.seats} onChange={(e) => setForm({ ...form, seats: e.target.value })} />
          </Field>
          <Field label="Zona">
            <select className={input} value={form.zone_id} onChange={(e) => setForm({ ...form, zone_id: e.target.value })}>
              <option value="">Pa zonë</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={`${btn.dark} h-11`} disabled={!valid}>
            {valid ? `Shto T${next}–T${next + count - 1}` : "Shto"}
          </button>
        </form>
        {tables.length > 0 && (
          <p className="mt-4 text-[15px]">
            <span className="font-bold">{tables.length} tavolina</span>
            <span className="text-guest-muted"> · {tables.map((t) => `T${t.number}`).join(", ")}</span>
          </p>
        )}
      </Card>
      <Later to="admin/tables">Ndryshoni numrat, vendet ose zonat më vonë:</Later>
      <Nav onBack={onBack} onNext={onNext} disabled={tables.length === 0} hint={tables.length === 0 ? "Shtoni të paktën një tavolinë." : undefined} />
    </WizardFrame>
  );
}

/* ------------------------------------------------------------------ 6 · QR codes */

function QrStep({ slug, name, onBack, onNext, onDownloaded }: { slug: string; name: string; onBack: () => void; onNext: () => void; onDownloaded: () => void }) {
  const [first, setFirst] = useState<TableRow | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [layout, setLayout] = useState<"a6" | "sheet">("a6");
  const [busy, setBusy] = useState(false);
  const base = window.location.origin;

  useEffect(() => {
    let url: string | null = null;
    api
      .get<TableRow[]>("/tables/")
      .then((t) => {
        const table = [...t].sort((a, b) => a.number - b.number)[0] ?? null;
        setFirst(table);
        return table ? api.blob(`/tables/${table.id}/qr.svg?base=${encodeURIComponent(base)}`) : null;
      })
      .then((blob) => {
        if (blob) {
          url = URL.createObjectURL(blob);
          setSvg(url);
        }
      })
      .catch(() => {});
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [base]);

  const get = async () => {
    setBusy(true);
    const ok = await attempt(() => download(`/tables/qr.pdf?base=${encodeURIComponent(base)}&layout=${layout}`, `${slug}-qr.pdf`));
    setBusy(false);
    if (ok) onDownloaded();
  };

  return (
    <WizardFrame step={6} title="Printoni kodet QR" sub="Vendosini në tavolina: mysafiri skanon dhe sheh menynë tuaj.">
      <div className="grid items-start gap-4 md:grid-cols-[280px_1fr]">
        <Card>
          <div className="flex flex-col items-center gap-2 text-center">
            <p className="font-display font-bold">{name}</p>
            {svg ? <img src={svg} alt={`Kodi QR i tavolinës ${first?.number}`} className="h-44 w-44" /> : <div className="h-44 w-44 animate-pulse rounded-xl bg-guest-chip" />}
            <p className="font-display text-2xl font-bold">Tavolina {first?.number ?? "–"}</p>
            <p className="text-xs text-guest-muted">Skanoni për menynë dhe porosisni nga telefoni</p>
          </div>
        </Card>
        <Card title="Formati">
          <div role="radiogroup" aria-label="Formati i printimit" className="flex flex-col gap-2">
            {(
              [
                ["a6", "Kartë tavoline A6 (një për faqe)"],
                ["sheet", "Ngjitëse, 6 për fletë A4"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 font-semibold ${layout === key ? "border-guest-ink bg-[#F1FBD4]" : "border-guest-line"}`}>
                <input type="radio" name="layout" checked={layout === key} onChange={() => setLayout(key)} />
                {label}
              </label>
            ))}
          </div>
          <button type="button" className={`${btn.dark} mt-4 h-12 w-full`} disabled={busy} onClick={get}>
            {busy ? "Po përgatitet…" : "Shkarko të gjitha QR (PDF)"}
          </button>
        </Card>
      </div>
      <Nav onBack={onBack} onNext={onNext} hint="Mund t'i printoni edhe më vonë te Tavolinat & QR." />
    </WizardFrame>
  );
}

/* ------------------------------------------------------------------ 7 · go live */

function GoLiveStep({ status, onBack, onJump, onLive }: { status: OnboardingStatus; onBack: () => void; onJump: (step: number) => void; onLive: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const c = status.checklist;
  const rows: [string, boolean, string, number, boolean][] = [
    ["Pamja e markës", c.branding, c.branding ? "Gati" : "Me pamjen standarde", 3, false],
    ["Menyja", c.items > 0, `${c.categories} kategori · ${c.items} pjata`, 4, true],
    ["Tavolinat", c.tables > 0, `${c.tables} tavolina${c.zones ? ` në ${c.zones} zona` : ""}`, 5, true],
    ["Kodet QR", c.qr_downloaded, c.qr_downloaded ? "Shkarkuar" : "Pa shkarkuar ende", 6, false],
  ];
  return (
    <WizardFrame step={7} title="Gati për mysafirët?" sub="Pasi të hapni, porositë nga tavolinat shkojnë direkt në kuzhinë.">
      <Card>
        <ul className="divide-y divide-guest-line">
          {rows.map(([label, ok, detail, step, required]) => (
            <li key={label} className="flex items-center gap-3 py-3">
              <span aria-hidden="true" className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${ok ? "bg-[#C8F135]" : required ? "bg-[#FDECEA] text-status-alert" : "bg-guest-chip text-guest-muted"}`}>
                {ok ? "✓" : required ? "!" : "–"}
              </span>
              <span className="flex-1">
                <span className="font-semibold">{label}</span>
                <span className="block text-sm text-guest-muted">{detail}</span>
              </span>
              <button type="button" className={`${btn.ghost} h-10`} onClick={() => onJump(step)}>
                Ndrysho
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Nav
        onBack={onBack}
        next={busy ? "Po hapet…" : "Hap restorantin"}
        disabled={busy || !status.can_go_live}
        hint={status.can_go_live ? undefined : "Duhen të paktën një pjatë dhe një tavolinë."}
        onNext={async () => {
          setBusy(true);
          await onLive();
          setBusy(false);
        }}
      />
    </WizardFrame>
  );
}

function LiveDone({ slug, name }: { slug: string; name: string }) {
  const [tablet, setTablet] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ tablet_path: string }[]>("/tables/tablets").then((t) => setTablet(t[0]?.tablet_path ?? null), () => {});
  }, []);
  return (
    <WizardFrame step={7} title={`${name} është live 🎉`} sub="Mysafirët mund të porosisin. Porositë shfaqen në kuzhinë dhe te kamarierët menjëherë.">
      <div className="grid gap-4 sm:grid-cols-3">
        <Link to={tenantPath(slug, "admin")} className={`${btn.primary} h-14 text-lg`}>
          Paneli
        </Link>
        <Link to={tenantPath(slug, "kitchen")} className={`${btn.outline} h-14 text-lg`}>
          Kuzhina
        </Link>
        {tablet && (
          <a href={tablet} target="_blank" rel="noreferrer" className={`${btn.outline} h-14 text-lg`}>
            Provo menynë e T1
          </a>
        )}
      </div>
      <Later to="admin/staff">Ftoni kamarierët dhe kuzhinën:</Later>
    </WizardFrame>
  );
}
