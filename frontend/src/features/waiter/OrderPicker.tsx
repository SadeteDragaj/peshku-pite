/* A waiter enters an order for a table (guest without the tablet, or "one more beer"): pick items,
 * sizes, extras and options, add a note, send. The order carries an Idempotency-Key that stays the
 * same while retrying, so a shaky connection never sends it twice. */

import { useEffect, useMemo, useState } from "react";
import { ApiError, api } from "../../lib/api";
import { useSlug } from "../../lib/tenant";
import { newIdempotencyKey } from "../tablet/outbox";
import { cartTotal, isOrderable, lineTotal, needsOptions, optionProblems, toggleOption, unitPrice } from "../tablet/pricing";
import type { CartLine, Category, MenuItem } from "../tablet/types";
import { btn, errText, input, money } from "../staff/kit";
import type { Order } from "../kds/types";

interface Props {
  tableId: string;
  tableNumber: number;
  onClose: () => void;
  onSent: (order: Order) => void;
}

export default function OrderPicker({ tableId, tableNumber, onClose, onSent }: Props) {
  const slug = useSlug();
  const [menu, setMenu] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cat, setCat] = useState<string>("");
  const [q, setQ] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [notes, setNotes] = useState("");
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per order: kept across retries, renewed only when the cart changes
  const [key, setKey] = useState(() => newIdempotencyKey("w"));

  const load = () =>
    api.get<Category[]>(`/guest/${encodeURIComponent(slug)}/menu`).then(
      (m) => {
        setMenu(m);
        setLoadError(null);
        setCat((c) => c || m[0]?.id || "");
      },
      (e) => setLoadError(errText(e)),
    );
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = (next: CartLine[]) => {
    setLines(next);
    setKey(newIdempotencyKey("w"));
    setError(null);
  };
  const add = (item: MenuItem, size = "", addonIds: string[] = [], optionIds: string[] = [], note = "") => {
    const same = lines.find(
      (l) => l.item.id === item.id && l.size === size && l.note === note && sameIds(l.addonIds, addonIds) && sameIds(l.optionIds ?? [], optionIds),
    );
    changed(
      same
        ? lines.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l))
        : [...lines, { uid: newIdempotencyKey("l"), item, size, addonIds, optionIds, chips: [], note, qty: 1 }],
    );
  };

  const shown = useMemo(() => {
    if (!menu) return [];
    const needle = q.trim().toLowerCase();
    if (needle) return menu.flatMap((c) => c.items).filter((i) => i.name.toLowerCase().includes(needle));
    return menu.find((c) => c.id === cat)?.items ?? [];
  }, [menu, cat, q]);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const order = await api.post<Order>(
        "/orders/",
        {
          table_id: tableId,
          notes,
          items: lines.map((l) => ({
            menu_item_id: l.item.id,
            quantity: l.qty,
            size: l.size,
            addon_ids: l.addonIds,
            option_ids: l.optionIds ?? [],
            special_instructions: l.note,
          })),
        },
        { "Idempotency-Key": key },
      );
      onSent(order);
    } catch (e) {
      // Refused (sold out, paused…): fix the cart, new key. Network: same key, safe to retry.
      if (e instanceof ApiError && e.status < 500) setKey(newIdempotencyKey("w"));
      setError(e instanceof TypeError ? "Pa lidhje – porosia s'u dërgua. Provoni sërish (nuk dyfishohet)." : errText(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-black/40" role="dialog" aria-label={`Porosi për tavolinën ${tableNumber}`}>
      <div className="m-auto flex h-full w-full flex-col overflow-hidden bg-guest-bg md:h-[92vh] md:max-w-5xl md:rounded-xl lg:flex-row">
        <section className="flex min-h-0 flex-1 flex-col">
          <header className="flex flex-none items-center gap-3 border-b border-guest-line bg-tablio-card px-4 py-3">
            <span className="flex-1 font-serif tracking-[-0.015em] text-xl font-medium">Porosi për T{tableNumber}</span>
            <button onClick={onClose} className={`${btn.ghost} h-11`}>
              Anulo
            </button>
          </header>
          <div className="flex flex-none flex-col gap-2 bg-tablio-card px-4 pb-3">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kërko në menu…" aria-label="Kërko" className={input} />
            {!q && menu && (
              <div className="scroll-thin flex gap-1.5 overflow-x-auto">
                {menu.map((c) => (
                  <button
                    key={c.id}
                    aria-pressed={cat === c.id}
                    onClick={() => setCat(c.id)}
                    className={`h-10 flex-none rounded-full px-4 text-sm font-semibold ${cat === c.id ? "bg-guest-ink text-tablio-on" : "bg-guest-chip"}`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-2 overflow-y-auto p-3 sm:grid-cols-2">
            {loadError && (
              <li className="col-span-full flex flex-col items-center gap-2 p-6 text-center">
                <span className="text-status-alert">{loadError}</span>
                <button className={`${btn.outline} h-10`} onClick={() => void load()}>
                  Provo sërish
                </button>
              </li>
            )}
            {!menu && !loadError && <li className="col-span-full p-6 text-center text-guest-muted">Po ngarkohet menyja…</li>}
            {shown.map((item) => {
              const ok = isOrderable(item);
              return (
                <li key={item.id}>
                  <button
                    disabled={!ok}
                    onClick={() => (needsOptions(item) ? setEditing(item) : add(item))}
                    className="flex w-full items-center gap-3 rounded-xl bg-tablio-card p-3 text-left disabled:opacity-50"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{item.name}</span>
                      <span className="text-sm text-guest-muted">
                        {item.available ? money(item.sizes.length ? Math.min(...item.sizes.map((s) => s.price)) : item.price) : "Ka mbaruar"}
                        {needsOptions(item) && item.available && " · me opsione"}
                      </span>
                    </span>
                    {ok && <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-tablio-olive text-xl font-semibold text-tablio-olive-ink">+</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <aside aria-label="Porosia" className="flex max-h-[45vh] flex-none flex-col border-t border-guest-line bg-tablio-card lg:max-h-none lg:w-[340px] lg:border-l lg:border-t-0">
          <h3 className="flex-none px-4 pt-3 font-serif tracking-[-0.015em] text-lg font-medium">Porosia · {lines.reduce((n, l) => n + l.qty, 0)}</h3>
          <ul className="min-h-0 flex-1 overflow-y-auto px-4">
            {lines.map((l) => (
              <li key={l.uid} className="flex items-center gap-2 border-b border-guest-line py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{l.item.name}</span>
                  <span className="block truncate text-xs text-guest-muted">{describe(l)}</span>
                </span>
                <button aria-label={`Një ${l.item.name} më pak`} onClick={() => changed(l.qty > 1 ? lines.map((x) => (x === l ? { ...x, qty: x.qty - 1 } : x)) : lines.filter((x) => x !== l))} className="h-9 w-9 rounded-full bg-guest-chip font-semibold">
                  −
                </button>
                <span className="w-5 text-center font-semibold tabular-nums">{l.qty}</span>
                <button aria-label={`Një ${l.item.name} më shumë`} onClick={() => changed(lines.map((x) => (x === l ? { ...x, qty: x.qty + 1 } : x)))} className="h-9 w-9 rounded-full bg-guest-chip font-semibold">
                  +
                </button>
                <span className="w-16 text-right text-sm tabular-nums">{money(lineTotal(l))}</span>
              </li>
            ))}
            {lines.length === 0 && <li className="py-6 text-center text-sm text-guest-muted">Zgjidhni artikujt nga menyja</li>}
          </ul>
          <div className="flex flex-none flex-col gap-2 p-4">
            <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="Shënim për kuzhinën (opsional)" aria-label="Shënim" className={input} />
            {error && (
              <p role="alert" className="rounded-xl bg-status-alert-tint p-2.5 text-sm font-semibold text-status-alert">
                {error}
              </p>
            )}
            <button disabled={!lines.length || sending} onClick={() => void send()} className={`${btn.primary} h-14 text-lg`}>
              {sending ? "Po dërgohet…" : `Dërgo në kuzhinë · ${money(cartTotal(lines))}`}
            </button>
          </div>
        </aside>
      </div>
      {editing && (
        <ItemOptions
          item={editing}
          onCancel={() => setEditing(null)}
          onAdd={(size, addons, options, note) => {
            add(editing, size, addons, options, note);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

function describe(l: CartLine) {
  const opts = (l.item.option_groups ?? []).flatMap((g) => g.options).filter((o) => (l.optionIds ?? []).includes(o.id));
  const addons = l.item.addons.filter((a) => l.addonIds.includes(a.id));
  return [l.size, ...opts.map((o) => o.name), ...addons.map((a) => a.name), l.note && `"${l.note}"`].filter(Boolean).join(" · ");
}

export function ItemOptions({
  item,
  onCancel,
  onAdd,
}: {
  item: MenuItem;
  onCancel: () => void;
  onAdd: (size: string, addonIds: string[], optionIds: string[], note: string) => void;
}) {
  const [size, setSize] = useState(item.sizes[0]?.code ?? "");
  const [addons, setAddons] = useState<string[]>([]);
  const [options, setOptions] = useState<string[]>(() =>
    (item.option_groups ?? []).filter((g) => g.required && g.max === 1 && g.options.length === 1).map((g) => g.options[0].id),
  );
  const [note, setNote] = useState("");
  const problems = optionProblems(item, options);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onCancel}>
      <div role="dialog" aria-label={item.name} onClick={(e) => e.stopPropagation()} className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-3xl bg-tablio-card sm:max-w-md sm:rounded-xl">
        <h3 className="flex-none px-5 pt-5 font-serif tracking-[-0.015em] text-xl font-medium">{item.name}</h3>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {item.sizes.length > 0 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-sm font-semibold">Madhësia</legend>
              {item.sizes.map((s) => (
                <label key={s.code} className="flex h-11 items-center gap-3 rounded-xl bg-guest-bg px-3">
                  <input type="radio" name="size" checked={size === s.code} onChange={() => setSize(s.code)} />
                  <span className="flex-1 font-semibold">{s.code}</span>
                  <span className="text-sm">{money(s.price)}</span>
                </label>
              ))}
            </fieldset>
          )}
          {(item.option_groups ?? []).map((g) => {
            const missing = problems.some((p) => p.group === g.id);
            return (
              <fieldset key={g.id} className="flex flex-col gap-1.5">
                <legend className="mb-1 text-sm font-semibold">
                  {g.name}{" "}
                  <span className={`font-semibold ${missing ? "text-status-alert" : "text-guest-muted"}`}>
                    {g.required ? "· e detyrueshme" : "· opsionale"}
                    {g.max > 1 && ` · deri në ${g.max}`}
                  </span>
                </legend>
                {g.options.map((o) => {
                  const on = options.includes(o.id);
                  return (
                    <button
                      key={o.id}
                      role={g.max === 1 ? "radio" : "checkbox"}
                      aria-checked={on}
                      onClick={() => setOptions(toggleOption(item, options, g.id, o.id))}
                      className={`flex h-11 items-center gap-3 rounded-xl px-3 text-left ${on ? "bg-guest-ink text-tablio-on" : "bg-guest-bg"}`}
                    >
                      <span className="flex-1 font-semibold">{o.name}</span>
                      {o.price > 0 && <span className="text-sm">+{money(o.price)}</span>}
                    </button>
                  );
                })}
              </fieldset>
            );
          })}
          {item.addons.length > 0 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-sm font-semibold">Shtesa</legend>
              {item.addons.map((a) => (
                <label key={a.id} className="flex h-11 items-center gap-3 rounded-xl bg-guest-bg px-3">
                  <input type="checkbox" checked={addons.includes(a.id)} onChange={(e) => setAddons(e.target.checked ? [...addons, a.id] : addons.filter((x) => x !== a.id))} />
                  <span className="flex-1 font-semibold">{a.name}</span>
                  <span className="text-sm">+{money(a.price)}</span>
                </label>
              ))}
            </fieldset>
          )}
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Shënim (p.sh. pa qepë)" aria-label="Shënim për artikullin" className={input} />
        </div>
        <div className="flex flex-none gap-2 border-t border-guest-line p-4">
          <button onClick={onCancel} className={`${btn.outline} h-12 flex-1`}>
            Anulo
          </button>
          <button disabled={problems.length > 0} onClick={() => onAdd(size, addons, options, note.trim())} className={`${btn.primary} h-12 flex-[2]`}>
            Shto · {money(unitPrice(item, size, addons, options))}
          </button>
        </div>
      </div>
    </div>
  );
}
