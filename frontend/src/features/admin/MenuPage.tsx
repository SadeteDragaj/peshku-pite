/* Menu manager: categories and dishes as photo cards, both reordered by drag and drop (or the
 * grip's arrow keys); price and availability change in place; a side panel edits everything else
 * (photo, SQ/EN texts, sizes, station, allergens, option groups). Every save reaches the guest
 * tablets at once (menu_changed). */

import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import { ALLERGEN_CODES, DIET_CODES, STRINGS } from "../tablet/i18n";
import type { Category, MenuItem, OptionGroup, SizeOption } from "../tablet/types";
import { DishPhoto } from "../tablet/ui";
import { Icon } from "../staff/chrome";
import { Drawer, GRIP, reorder, useDragList } from "../staff/drawer";
import { Empty, ErrorState, Field, ImageField, Skeleton, Toggle, attempt, btn, can, input, money, useLiveReload, useLoad, useMe } from "../staff/kit";
import type { OpsSettings, Station } from "../staff/types";
import { Page } from "./AdminShell";

type Draft = Omit<MenuItem, "id" | "sort_order"> & { id?: string; sort_order?: number };

const blank = (category_id: string, station = "kitchen"): Draft => ({
  category_id,
  name: "",
  name_en: "",
  description: "",
  description_en: "",
  price: 0,
  image_url: "",
  available: true,
  is_popular: false,
  is_signature: false,
  is_alcoholic: false,
  station,
  sizes: [],
  addons: [],
  allergens: [],
  option_groups: [],
});

const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

/** What the item editor sends: only fields the API accepts; price follows the first size. */
export function itemBody(d: Draft) {
  const price = d.sizes.length ? d.sizes[0].price : d.price;
  return {
    category_id: d.category_id,
    name: d.name.trim(),
    name_en: d.name_en.trim(),
    description: d.description.trim(),
    description_en: d.description_en.trim(),
    price,
    image_url: d.image_url.trim(),
    available: d.available,
    is_popular: d.is_popular,
    is_signature: d.is_signature,
    is_alcoholic: d.is_alcoholic,
    station: d.station,
    sizes: d.sizes,
    addons: d.addons,
    allergens: d.allergens ?? [],
    option_groups: (d.option_groups ?? []).map((g) => ({ ...g, options: g.options.filter((o) => o.name.trim()) })),
  };
}

/** Problems that would make the API refuse the item, in Albanian; [] = ready to save. */
export function draftProblems(d: Draft): string[] {
  const out: string[] = [];
  if (!d.name.trim()) out.push("Emri mungon.");
  const price = d.sizes.length ? d.sizes[0].price : d.price;
  if (!(price > 0)) out.push("Çmimi duhet të jetë më i madh se 0.");
  if (d.sizes.some((s) => !s.code.trim() || !(s.price > 0))) out.push("Çdo madhësi ka emër dhe çmim.");
  for (const g of d.option_groups ?? []) {
    if (!g.name.trim()) out.push("Çdo grup opsionesh ka emër.");
    if (!g.options.some((o) => o.name.trim())) out.push(`Grupi “${g.name || "pa emër"}” s'ka asnjë opsion.`);
  }
  return out;
}

export default function MenuPage() {
  const slug = useSlug();
  const me = useMe();
  const hotel = useTenant().settings.venue === "hotel";
  const menu = useLoad<Category[]>(`/guest/${encodeURIComponent(slug)}/menu`);
  const settings = useLoad<OpsSettings>("/restaurant/settings");
  useLiveReload(
    () => {
      void menu.reload();
      void settings.reload();
    },
    (e) => e.event === "menu_changed" || e.event === "settings_changed",
  );
  const [catId, setCatId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [q, setQ] = useState("");
  // The order just dragged, shown at once until the server's menu comes back
  const [moved, setMoved] = useState<Category[] | null>(null);
  useEffect(() => setMoved(null), [menu.data]);

  const cats = moved ?? menu.data ?? [];
  const current = cats.find((c) => c.id === catId) ?? cats[0];
  const stations = settings.data?.stations ?? [{ code: "kitchen", name: "Kuzhina" }];
  const stationName = (c: string) => stations.find((s) => s.code === c)?.name ?? c;
  const all = cats.flatMap((c) => c.items);
  const soldOut = all.filter((i) => !i.available).length;
  const searching = !!q.trim();
  const shown = searching ? all.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())) : current?.items ?? [];

  const saveOrder = async (next: Category[], body: { categories?: string[]; items?: string[] }) => {
    setMoved(next);
    if (!(await attempt(() => api.put("/menu/order", body), "Renditja u ruajt"))) setMoved(null);
    void menu.reload();
  };
  const moveCategory = (from: number, to: number) => {
    // Stay on the category being shown: "the first one" changes when the order does
    if (current && !catId) setCatId(current.id);
    const next = reorder(cats, from, to);
    void saveOrder(next, { categories: next.map((c) => c.id) });
  };
  const moveItem = (from: number, to: number) => {
    if (!current) return;
    const items = reorder(current.items, from, to);
    void saveOrder(
      cats.map((c) => (c.id === current.id ? { ...c, items } : c)),
      { items: items.map((i) => i.id) },
    );
  };
  const catDrag = useDragList(cats.length, moveCategory);
  const itemDrag = useDragList(shown.length, moveItem);

  const patch = (item: MenuItem, body: Partial<MenuItem>, ok?: string) =>
    attempt(() => api.patch(`/menu/items/${item.id}`, body), ok).then((done) => {
      void menu.reload();
      return done;
    });

  const addCategory = async () => {
    const name = window.prompt("Emri i kategorisë së re");
    if (!name?.trim()) return;
    await attempt(() => api.post("/menu/categories", { name: name.trim(), sort_order: cats.length }), "Kategoria u shtua");
    void menu.reload();
  };
  const renameCategory = async (c: Category) => {
    const name = window.prompt("Emri i ri", c.name);
    if (!name?.trim() || name === c.name) return;
    await attempt(() => api.patch(`/menu/categories/${c.id}`, { name: name.trim() }), "U riemërua");
    void menu.reload();
  };
  const deleteCategory = async (c: Category) => {
    if (!window.confirm(`Ta fshij kategorinë “${c.name}” me ${c.items.length} pjata?`)) return;
    if (await attempt(() => api.del(`/menu/categories/${c.id}`), "Kategoria u fshi")) setCatId(null);
    void menu.reload();
  };
  const newDish = () => current && setDraft(blank(current.id, stations[0]?.code));

  return (
    <Page
      title="Menyja"
      sub={menu.data ? `${all.length} pjata · ${soldOut} kanë mbaruar · ndryshimet shfaqen menjëherë te mysafirët` : undefined}
      actions={
        <>
          <button className={`${btn.outline} h-11`} onClick={() => setShowSettings(true)}>
            Kuzhina: kohët & stacionet
          </button>
          {current && (
            <button className={`${btn.primary} h-11`} onClick={newDish}>
              + Pjatë
            </button>
          )}
        </>
      }
    >
      {!menu.data ? (
        menu.error ? <ErrorState text={menu.error} onRetry={() => void menu.reload()} /> : <Skeleton rows={6} />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
          <aside aria-label="Kategoritë" className="flex animate-enter flex-col gap-1 rounded-[18px] border border-tablio-line/70 bg-tablio-card p-2 lg:sticky lg:top-4">
            <p className="label-caps px-3 pb-1 pt-2 text-tablio-faint">Kategoritë</p>
            <ul className="scroll-thin flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
              {cats.map((c, i) => {
                const on = c.id === current?.id && !searching;
                return (
                  <li
                    key={c.id}
                    {...catDrag.item(i)}
                    className={`group flex flex-none items-center rounded-xl transition-[background-color,box-shadow,opacity] data-[dragging=true]:opacity-40 data-[over=true]:shadow-[inset_0_2px_0_rgb(var(--t-olive))] ${
                      on ? "bg-tablio-ink text-tablio-on" : "hover:bg-tablio-chip/70"
                    }`}
                  >
                    <button {...catDrag.handle(i, c.name)} className={`hidden h-11 w-7 flex-none cursor-grab items-center justify-center rounded-l-xl lg:flex ${on ? "text-tablio-on/60" : "text-tablio-faint"}`}>
                      <Icon d={GRIP} size={16} />
                    </button>
                    <button onClick={() => (setCatId(c.id), setQ(""))} aria-current={on ? "true" : undefined} className="flex h-11 min-w-0 flex-1 items-center gap-2 px-3 text-left font-medium lg:pl-0">
                      <span className="truncate">{c.name}</span>
                      <span className={`ml-auto text-xs tabular-nums ${on ? "text-tablio-on/70" : "text-tablio-muted"}`}>{c.items.length}</span>
                    </button>
                    {on && (
                      <span className="hidden flex-none items-center pr-1 lg:flex">
                        <button aria-label={`Riemërto ${c.name}`} onClick={() => void renameCategory(c)} className="h-8 w-7 rounded text-tablio-on/80 hover:text-tablio-on">
                          ✎
                        </button>
                        <button aria-label={`Fshij ${c.name}`} onClick={() => void deleteCategory(c)} className="h-8 w-7 rounded text-tablio-on/80 hover:text-tablio-on">
                          ×
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <button onClick={() => void addCategory()} className={`${btn.ghost} h-11 justify-start`}>
              + Kategori
            </button>
          </aside>

          <section aria-label="Pjatat" className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="min-w-0 flex-1 font-serif text-[22px] font-medium tracking-[-0.015em]">
                {searching ? `Kërkimi: “${q.trim()}”` : current?.name ?? "Menyja"}
                <span className="ml-2 font-sans text-sm font-normal text-tablio-muted">
                  {shown.length} {shown.length === 1 ? "pjatë" : "pjata"}
                  {!searching && shown.length > 1 && " · tërhiqni kartat për t'i renditur"}
                </span>
              </h2>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kërko në gjithë menunë…" aria-label="Kërko pjatën" className={`${input} w-full sm:w-72`} />
            </div>
            {hotel && current && !searching && (
              <ServiceHours key={`${current.id} ${current.available_from} ${current.available_to}`} category={current} onSaved={() => void menu.reload()} />
            )}
            {cats.length === 0 ? (
              <Empty title="Menyja është bosh" body="Filloni me një kategori, p.sh. “Zgara”." action={<button className={`${btn.primary} h-11`} onClick={() => void addCategory()}>+ Kategori</button>} />
            ) : shown.length === 0 ? (
              <Empty title={searching ? "Asgjë nuk u gjet" : "S'ka pjata në këtë kategori"} action={current && !searching ? <button className={`${btn.primary} h-11`} onClick={newDish}>+ Pjatë</button> : undefined} />
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3" data-testid="dish-grid">
                {shown.map((item, i) => (
                  <DishCard
                    key={item.id}
                    item={item}
                    drag={searching ? null : { item: itemDrag.item(i), handle: itemDrag.handle(i, item.name) }}
                    station={stationName(item.station)}
                    selected={draft?.id === item.id}
                    canToggle={can(me, "toggle_sold_out")}
                    onOpen={() => setDraft({ ...item, allergens: item.allergens ?? [], option_groups: item.option_groups ?? [] })}
                    onAvailable={(v) => void attempt(() => api.put(`/menu/items/${item.id}/availability`, { available: v }), v ? `${item.name} ka sërish` : `${item.name}: mbaroi`).then(() => menu.reload())}
                    onPrice={(body) => void patch(item, body, "Çmimi u ruajt")}
                  />
                ))}
                {!searching && current && (
                  <li>
                    <button onClick={newDish} className="flex h-full min-h-[220px] w-full flex-col items-center justify-center gap-2 rounded-[16px] border border-dashed border-tablio-line-strong text-tablio-muted transition-colors hover:border-tablio-ink hover:text-tablio-ink">
                      <span className="text-2xl leading-none">+</span>
                      <span className="text-sm font-medium">Pjatë e re në “{current.name}”</span>
                    </button>
                  </li>
                )}
              </ul>
            )}
          </section>
        </div>
      )}
      {draft && (
        <Drawer label="Redaktori i pjatës" onClose={() => setDraft(null)}>
          <ItemEditor
            key={draft.id ?? "new"}
            initial={draft}
            categories={cats}
            stations={stations}
            onCancel={() => setDraft(null)}
            onSaved={() => {
              setDraft(null);
              void menu.reload();
            }}
          />
        </Drawer>
      )}
      {showSettings && settings.data && (
        <KitchenSettings settings={settings.data} usedStations={new Set(all.map((i) => i.station))} onClose={() => setShowSettings(false)} onSaved={() => void settings.reload()} />
      )}
    </Page>
  );
}

/* ------------------------------------------------------------------ hotels: when a category is served */

function ServiceHours({ category, onSaved }: { category: Category; onSaved: () => void }) {
  const [from, setFrom] = useState(category.available_from ?? "");
  const [to, setTo] = useState(category.available_to ?? "");
  const [busy, setBusy] = useState(false);
  const changed = from !== (category.available_from ?? "") || to !== (category.available_to ?? "");
  const save = async (available_from: string | null, available_to: string | null, ok: string) => {
    setBusy(true);
    if (await attempt(() => api.patch(`/menu/categories/${category.id}`, { available_from, available_to }), ok)) onSaved();
    setBusy(false);
  };
  const time = `${input} !w-[120px] tabular-nums`;
  return (
    <div role="group" aria-label="Orari i shërbimit" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] border border-tablio-line/70 bg-tablio-card px-4 py-3">
      <span className="text-sm font-semibold">Shërbehet</span>
      <input type="time" aria-label="Nga ora" value={from} onChange={(e) => setFrom(e.target.value)} className={time} />
      <span aria-hidden="true">–</span>
      <input type="time" aria-label="Deri në orën" value={to} onChange={(e) => setTo(e.target.value)} className={time} />
      {changed && (
        <button type="button" disabled={busy || !from || !to || from === to} onClick={() => void save(from, to, "Orari u ruajt")} className={`${btn.primary} h-11`}>
          Ruaj orarin
        </button>
      )}
      {category.available_from && (
        <button type="button" disabled={busy} onClick={() => void save(null, null, "Shërbehet gjithë ditën")} className={`${btn.ghost} h-11`}>
          Gjithë ditën
        </button>
      )}
      <span className="text-[13px] text-tablio-muted">
        {category.available_from ? "Jashtë orarit, mysafirët mund ta porosisin vetëm për më vonë." : "Pa orar: shërbehet gjithë ditën."}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ dish card */

type DragProps = { item: ReturnType<ReturnType<typeof useDragList>["item"]>; handle: ReturnType<ReturnType<typeof useDragList>["handle"]> };

function DishCard({
  item,
  drag,
  station,
  selected,
  canToggle,
  onOpen,
  onAvailable,
  onPrice,
}: {
  item: MenuItem;
  drag: DragProps | null;
  station: string;
  selected: boolean;
  canToggle: boolean;
  onOpen: () => void;
  onAvailable: (v: boolean) => void;
  onPrice: (body: Partial<MenuItem>) => void;
}) {
  const groups = item.option_groups?.length ?? 0;
  const diet = (item.allergens ?? []).filter((a) => (DIET_CODES as readonly string[]).includes(a)).map((a) => STRINGS.sq.allergen[a]);
  const meta = [station, groups && `${groups} ${groups === 1 ? "grup" : "grupe"} opsionesh`, ...diet].filter(Boolean).join(" · ");
  return (
    <li
      {...(drag?.item ?? {})}
      aria-label={item.name}
      className={`group relative flex flex-col overflow-hidden rounded-[16px] border bg-tablio-card transition-[box-shadow,opacity,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgb(var(--t-shadow)/.08)] data-[dragging=true]:opacity-40 data-[over=true]:ring-2 data-[over=true]:ring-tablio-olive ${
        selected ? "border-tablio-ink" : "border-tablio-line/70"
      }`}
    >
      <button onClick={onOpen} className="block text-left" aria-label={`Ndrysho ${item.name}`}>
        <DishPhoto item={item} dim={!item.available} className="aspect-[4/3] w-full" sizes="240px" />
      </button>
      {drag && (
        <button {...drag.handle} className="absolute left-2 top-2 flex h-8 w-8 cursor-grab items-center justify-center rounded-full bg-tablio-card/90 text-tablio-muted opacity-0 shadow-sm backdrop-blur transition-opacity focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          <Icon d={GRIP} size={16} />
        </button>
      )}
      {!item.available && <span className="absolute right-2 top-2 rounded-full bg-status-alert-tint px-2.5 py-1 text-xs font-semibold text-status-alert-deep">Ka mbaruar</span>}
      <div className="flex flex-1 flex-col gap-2 p-3">
        <button onClick={onOpen} className="text-left">
          <span className={`line-clamp-2 font-medium leading-snug ${item.available ? "" : "text-tablio-faint"}`}>{item.name}</span>
          {meta && <span className="mt-0.5 block truncate text-xs text-tablio-muted">{meta}</span>}
        </button>
        <div className="mt-auto flex items-center justify-between gap-2">
          {item.sizes.length ? (
            <span className="truncate text-sm tabular-nums" title={item.sizes.map((s) => `${s.code} ${money(s.price)}`).join(" · ")}>
              <span className="text-tablio-muted">nga </span>
              <b className="font-semibold">{money(Math.min(...item.sizes.map((s) => s.price)))}</b>
            </span>
          ) : (
            <PriceInput value={item.price} onSave={(price) => onPrice({ price })} label={`Çmimi: ${item.name}`} />
          )}
          {canToggle && <Toggle on={item.available} onChange={onAvailable} label={`${item.name} në dispozicion`} />}
        </div>
      </div>
    </li>
  );
}

function PriceInput({ value, onSave, label }: { value: number; onSave: (v: number) => void; label: string }) {
  const [text, setText] = useState(value > 0 ? value.toFixed(2) : "");
  useEffect(() => setText(value > 0 ? value.toFixed(2) : ""), [value]);
  const commit = () => {
    const n = Math.round(parseFloat(text.replace(",", ".")) * 100) / 100;
    if (Number.isFinite(n) && n > 0 && n !== value) onSave(n);
    else setText(value > 0 ? value.toFixed(2) : "");
  };
  return (
    <label className="-ml-2 flex h-9 items-center gap-1 rounded-lg border border-transparent px-2 transition-colors focus-within:border-tablio-ink hover:border-tablio-line">
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        style={{ width: `${Math.max(4, text.length) + 0.5}ch` }}
        className="bg-transparent font-semibold tabular-nums outline-none"
      />
      <span className="text-sm text-tablio-muted">€</span>
    </label>
  );
}

const num = (s: string) => {
  const n = Math.round(parseFloat(s.replace(",", ".")) * 100) / 100;
  return Number.isFinite(n) ? n : 0;
};

/* ------------------------------------------------------------------ editor */

function ItemEditor({
  initial,
  categories,
  stations,
  onCancel,
  onSaved,
}: {
  initial: Draft;
  categories: Category[];
  stations: Station[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [lang, setLang] = useState<"sq" | "en">("sq");
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const problems = draftProblems(d);
  const isNew = !d.id;

  const save = async () => {
    setSaving(true);
    const ok = await attempt(
      () => (isNew ? api.post("/menu/items", itemBody(d)) : api.patch(`/menu/items/${d.id}`, itemBody(d))),
      isNew ? "Pjata u shtua në menu" : "U ruajt – mysafirët e shohin tani",
    );
    setSaving(false);
    if (ok) onSaved();
  };
  const remove = async () => {
    if (!d.id || !window.confirm(`Ta fshij “${d.name}” nga menyja?`)) return;
    if (await attempt(() => api.del(`/menu/items/${d.id}`), "Pjata u fshi")) onSaved();
  };

  const toggleAllergen = (code: string) =>
    set({ allergens: (d.allergens ?? []).includes(code) ? (d.allergens ?? []).filter((c) => c !== code) : [...(d.allergens ?? []), code] });

  return (
    <form
      aria-label={isNew ? "Pjatë e re" : `Ndrysho ${initial.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!problems.length) void save();
      }}
      className="flex flex-col gap-4 p-6"
    >
      <header className="flex items-center gap-3 pr-10">
        <h2 className="flex-1 font-serif tracking-[-0.015em] text-xl font-medium">{isNew ? "Pjatë e re" : d.name || "Pa emër"}</h2>
        <Toggle on={d.available} onChange={(v) => set({ available: v })} label="Në dispozicion" />
      </header>

      <ImageField
        label="Foto e pjatës"
        kind="item"
        value={d.image_url}
        onChange={(url) => set({ image_url: url })}
        previewClass="h-24 w-28"
        hint="JPEG, PNG ose WebP – e zvogëlojmë vetë (edhe një kopje e vogël për kartat e menysë)."
      />

      <div role="tablist" aria-label="Gjuha" className="flex gap-1 self-start rounded-xl bg-guest-chip p-1">
        {(["sq", "en"] as const).map((l) => (
          <button key={l} type="button" role="tab" aria-selected={lang === l} onClick={() => setLang(l)} className={`h-9 rounded-lg px-4 text-sm font-semibold ${lang === l ? "bg-tablio-card shadow-sm" : "text-guest-muted"}`}>
            {l === "sq" ? "Shqip" : "English"}
          </button>
        ))}
      </div>
      {lang === "sq" ? (
        <>
          <Field label="Emri">
            <input value={d.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} className={input} required />
          </Field>
          <Field label="Përshkrimi">
            <textarea value={d.description} onChange={(e) => set({ description: e.target.value })} rows={3} className={`${input} h-auto py-2`} />
          </Field>
        </>
      ) : (
        <>
          <Field label="Name (EN)" hint="Bosh = shfaqet emri shqip">
            <input value={d.name_en} onChange={(e) => set({ name_en: e.target.value })} maxLength={200} className={input} />
          </Field>
          <Field label="Description (EN)">
            <textarea value={d.description_en} onChange={(e) => set({ description_en: e.target.value })} rows={3} className={`${input} h-auto py-2`} />
          </Field>
        </>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Kategoria">
          <select value={d.category_id} onChange={(e) => set({ category_id: e.target.value })} className={input}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Stacioni">
          <select value={d.station} onChange={(e) => set({ station: e.target.value })} className={input}>
            {stations.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
            {!stations.some((s) => s.code === d.station) && <option value={d.station}>{d.station}</option>}
          </select>
        </Field>
      </div>

      <Sizes d={d} set={set} />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Alergjenët</legend>
        <div className="flex flex-wrap gap-1.5">
          {[...ALLERGEN_CODES, ...DIET_CODES].map((code) => {
            const on = (d.allergens ?? []).includes(code);
            const isDiet = (DIET_CODES as readonly string[]).includes(code);
            return (
              <button
                key={code}
                type="button"
                aria-pressed={on}
                onClick={() => toggleAllergen(code)}
                className={`h-9 rounded-full border px-3 text-sm font-semibold ${on ? (isDiet ? "border-status-ready-deep bg-status-ready-tint text-status-ready-deep" : "border-guest-ink bg-guest-ink text-tablio-on") : "border-guest-line bg-tablio-card"}`}
              >
                {STRINGS.sq.allergen[code]}
              </button>
            );
          })}
        </div>
        <span className="text-xs text-guest-muted">Asnjë e zgjedhur = “pa shënuar” për mysafirët.</span>
      </fieldset>

      <OptionGroups groups={d.option_groups ?? []} onChange={(g) => set({ option_groups: g })} />

      <div className="flex flex-wrap gap-4 text-sm font-semibold">
        {(
          [
            ["is_popular", "Popullore"],
            ["is_signature", "Specialiteti ynë"],
            ["is_alcoholic", "Alkool (18+)"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" checked={d[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<Draft>)} className="h-5 w-5" />
            {label}
          </label>
        ))}
      </div>

      {problems.length > 0 && (
        <ul className="rounded-xl bg-status-preparing-tint p-3 text-sm font-semibold text-status-preparing-deep">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <footer className="flex gap-2">
        {!isNew && (
          <button type="button" onClick={() => void remove()} className={`${btn.danger} h-12`}>
            Fshij
          </button>
        )}
        <span className="flex-1" />
        <button type="button" onClick={onCancel} className={`${btn.outline} h-12`}>
          Anulo
        </button>
        <button type="submit" disabled={problems.length > 0 || saving} className={`${btn.primary} h-12 px-6`}>
          {saving ? "Po ruhet…" : "Ruaj"}
        </button>
      </footer>
    </form>
  );
}

function Sizes({ d, set }: { d: Draft; set: (p: Partial<Draft>) => void }) {
  const sizes = d.sizes;
  const update = (i: number, p: Partial<SizeOption>) => set({ sizes: sizes.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-semibold">Çmimi</legend>
      {sizes.length === 0 ? (
        <div className="flex items-center gap-2">
          <input aria-label="Çmimi (€)" inputMode="decimal" defaultValue={d.price ? d.price.toFixed(2) : ""} onChange={(e) => set({ price: num(e.target.value) })} placeholder="0,00" className={`${input} !w-32 flex-none text-right font-semibold`} />
          <span className="text-sm text-guest-muted">€</span>
          <button type="button" className={`${btn.ghost} h-10 text-sm`} onClick={() => set({ sizes: [{ code: "M", price: d.price }, { code: "L", price: 0 }] })}>
            + Madhësi
          </button>
        </div>
      ) : (
        <>
          {sizes.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <input aria-label={`Madhësia ${i + 1}`} value={s.code} onChange={(e) => update(i, { code: e.target.value })} placeholder="p.sh. 0,5 L" className={`${input} min-w-0 flex-1`} />
              <input aria-label={`Çmimi i madhësisë ${i + 1}`} inputMode="decimal" defaultValue={s.price ? s.price.toFixed(2) : ""} onChange={(e) => update(i, { price: num(e.target.value) })} placeholder="0,00" className={`${input} !w-28 flex-none text-right font-semibold`} />
              <button type="button" aria-label="Hiq madhësinë" className={`${btn.ghost} h-10`} onClick={() => set({ sizes: sizes.filter((_, j) => j !== i), price: i === 0 ? sizes[1]?.price ?? d.price : d.price })}>
                ×
              </button>
            </div>
          ))}
          <button type="button" className={`${btn.ghost} h-10 self-start text-sm`} onClick={() => set({ sizes: [...sizes, { code: "", price: 0 }] })}>
            + Madhësi
          </button>
        </>
      )}
    </fieldset>
  );
}

function OptionGroups({ groups, onChange }: { groups: OptionGroup[]; onChange: (g: OptionGroup[]) => void }) {
  const upd = (i: number, p: Partial<OptionGroup>) => onChange(groups.map((g, j) => (j === i ? { ...g, ...p } : g)));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-semibold">Grupet e opsioneve</legend>
      {groups.map((g, i) => (
        <div key={g.id} className="flex flex-col gap-2 rounded-xl border border-guest-line p-3">
          <div className="flex items-center gap-2">
            <input aria-label="Emri i grupit" value={g.name} onChange={(e) => upd(i, { name: e.target.value })} placeholder="p.sh. Garnitura" className={`${input} min-w-0 flex-1 font-semibold`} />
            <button type="button" aria-label={`Hiq grupin ${g.name}`} className={`${btn.ghost} h-10`} onClick={() => onChange(groups.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
          <input aria-label="Emri i grupit (EN)" value={g.name_en} onChange={(e) => upd(i, { name_en: e.target.value })} placeholder="English (opsional)" className={`${input} h-9 text-sm`} />
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={g.required} onChange={(e) => upd(i, { required: e.target.checked })} className="h-5 w-5" />E detyrueshme
            </label>
            <label className="flex items-center gap-2">
              Zgjedh deri në
              <input aria-label="Sa mund të zgjidhen" type="number" min={0} max={30} value={g.max} onChange={(e) => upd(i, { max: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })} className="h-9 w-16 rounded-lg border border-guest-line px-2" />
              <span className="text-guest-muted">(0 = pa kufi)</span>
            </label>
          </div>
          {g.options.map((o, k) => (
            <div key={o.id} className="flex items-center gap-2">
              <input aria-label="Opsioni" value={o.name} onChange={(e) => upd(i, { options: g.options.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })} placeholder="p.sh. Patate" className={`${input} h-10 min-w-0 flex-1`} />
              <input aria-label="Opsioni (EN)" value={o.name_en} onChange={(e) => upd(i, { options: g.options.map((x, j) => (j === k ? { ...x, name_en: e.target.value } : x)) })} placeholder="EN" className={`${input} h-10 !w-24 flex-none`} />
              <input aria-label="Shtesa në çmim" inputMode="decimal" defaultValue={o.price ? o.price.toFixed(2) : ""} onChange={(e) => upd(i, { options: g.options.map((x, j) => (j === k ? { ...x, price: num(e.target.value) } : x)) })} placeholder="+0,00" className={`${input} h-10 !w-20 flex-none text-right`} />
              <button type="button" aria-label="Hiq opsionin" className={`${btn.ghost} h-10`} onClick={() => upd(i, { options: g.options.filter((_, j) => j !== k) })}>
                ×
              </button>
            </div>
          ))}
          <button type="button" className={`${btn.ghost} h-9 self-start text-sm`} disabled={g.options.length >= 30} onClick={() => upd(i, { options: [...g.options, { id: newId("o"), name: "", name_en: "", price: 0 }] })}>
            + Opsion
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={groups.length >= 10}
        className={`${btn.outline} h-10 self-start text-sm`}
        onClick={() => onChange([...groups, { id: newId("g"), name: "", name_en: "", required: false, max: 1, options: [{ id: newId("o"), name: "", name_en: "", price: 0 }] }])}
      >
        + Grup opsionesh
      </button>
    </fieldset>
  );
}

/* ------------------------------------------------------------------ kitchen settings */

function KitchenSettings({ settings, usedStations, onClose, onSaved }: { settings: OpsSettings; usedStations: Set<string>; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState(settings);
  const problems = useMemo(() => {
    const out: string[] = [];
    if (!(s.kitchen_late_min > s.kitchen_warn_min)) out.push("Koha “vonë” duhet të jetë më e madhe se “kujdes”.");
    if (!s.stations.length) out.push("Duhet të paktën një stacion.");
    const codes = s.stations.map((x) => x.code);
    if (new Set(codes).size !== codes.length) out.push("Kodet e stacioneve duhet të jenë të ndryshëm.");
    if (codes.some((c) => !/^[a-z0-9_-]{1,20}$/.test(c))) out.push("Kodi: shkronja të vogla, numra, - ose _ (deri 20).");
    if (s.stations.some((x) => !x.name.trim())) out.push("Çdo stacion ka emër.");
    return out;
  }, [s]);
  const save = async () => {
    if (await attempt(() => api.put("/restaurant/settings", s), "U ruajt – ekranet e kuzhinës përditësohen")) {
      onSaved();
      onClose();
    }
  };
  const numField = (k: "kitchen_warn_min" | "kitchen_late_min" | "ticket_target_min", label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <input type="number" min={1} max={120} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) || 0 })} className={input} />
    </Field>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-label="Kuzhina: kohët dhe stacionet" onClick={(e) => e.stopPropagation()} className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-3xl bg-tablio-card sm:max-w-lg sm:rounded-xl">
        <h2 className="px-5 pt-5 font-serif tracking-[-0.015em] text-xl font-medium">Kuzhina: kohët & stacionet</h2>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="grid grid-cols-3 gap-3">
            {numField("kitchen_warn_min", "Kujdes (min)", "Biletat bëhen portokalli")}
            {numField("kitchen_late_min", "Vonë (min)", "Biletat bëhen të kuqe")}
            {numField("ticket_target_min", "Objektivi (min)", "Paneli live")}
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">Stacionet</legend>
            {s.stations.map((st, i) => {
              const used = usedStations.has(settings.stations[i]?.code ?? "") && settings.stations[i]?.code === st.code;
              return (
                <div key={i} className="flex items-center gap-2">
                  <input aria-label="Emri i stacionit" value={st.name} onChange={(e) => setS({ ...s, stations: s.stations.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="p.sh. Zgara" className={`${input} min-w-0 flex-1`} />
                  <input
                    aria-label="Kodi i stacionit"
                    value={st.code}
                    disabled={used}
                    title={used ? "Ka pjata në këtë stacion – kodi nuk ndryshon" : undefined}
                    onChange={(e) => setS({ ...s, stations: s.stations.map((x, j) => (j === i ? { ...x, code: e.target.value.toLowerCase() } : x)) })}
                    placeholder="zgara"
                    className={`${input} !w-28 flex-none font-mono text-sm`}
                  />
                  <button
                    type="button"
                    aria-label={`Hiq ${st.name}`}
                    disabled={used}
                    title={used ? "Kaloni fillimisht pjatat në një stacion tjetër" : undefined}
                    onClick={() => setS({ ...s, stations: s.stations.filter((_, j) => j !== i) })}
                    className={`${btn.ghost} h-10`}
                  >
                    ×
                  </button>
                </div>
              );
            })}
            <button type="button" className={`${btn.ghost} h-10 self-start text-sm`} onClick={() => setS({ ...s, stations: [...s.stations, { code: "", name: "" }] })}>
              + Stacion
            </button>
          </fieldset>
          {problems.length > 0 && (
            <ul className="rounded-xl bg-status-preparing-tint p-3 text-sm font-semibold text-status-preparing-deep">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
        <footer className="flex gap-2 border-t border-guest-line p-4">
          <button className={`${btn.outline} h-12 flex-1`} onClick={onClose}>
            Anulo
          </button>
          <button className={`${btn.primary} h-12 flex-[2]`} disabled={problems.length > 0} onClick={() => void save()}>
            Ruaj
          </button>
        </footer>
      </div>
    </div>
  );
}

