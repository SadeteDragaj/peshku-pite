/* Dish detail sheet: size, add-ons, kitchen note, quantity → add to order (or save an edit). */

import { useState } from "react";
import { NOTE_CHIPS } from "./i18n";
import { eur, itemDesc, itemName, optionProblems, sizesDiffer, toggleOption, unitPrice } from "./pricing";
import { useTablet } from "./store";
import type { CartLine, MenuItem } from "./types";
import { AllergenTags, CloseButton, DishPhoto, Icon, Modal, Stepper, primaryBtn, useT } from "./ui";

export type LineDraft = Omit<CartLine, "uid">;

export function newDraft(item: MenuItem): LineDraft {
  return {
    item,
    size: item.sizes[0]?.code ?? "",
    addonIds: [],
    // A required pick-one group with a single choice is chosen already
    optionIds: (item.option_groups ?? []).filter((g) => g.required && g.max === 1 && g.options.length === 1).map((g) => g.options[0].id),
    chips: [],
    note: "",
    qty: 1,
  };
}

export default function DishSheet({
  initial,
  editing = false,
  onConfirm,
  onClose,
}: {
  initial: LineDraft;
  editing?: boolean;
  onConfirm: (line: LineDraft) => void;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const [line, setLine] = useState<LineDraft>(initial);
  const { item } = line;
  const set = (patch: Partial<LineDraft>) => setLine((l) => ({ ...l, ...patch }));
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const optionIds = line.optionIds ?? [];
  const total = unitPrice(item, line.size, line.addonIds, optionIds) * line.qty;
  const missing = optionProblems(item, optionIds);
  const name = itemName(item, lang);
  const desc = itemDesc(item, lang);
  const showSizePrices = sizesDiffer(item);

  return (
    <Modal
      label={name}
      onClose={onClose}
      className="flex h-[94dvh] flex-col !overflow-hidden sm:h-[min(740px,calc(100dvh-48px))] sm:w-[min(1080px,calc(100vw-48px))] md:flex-row md:gap-2 md:p-3"
    >
      <div className="relative h-56 w-full flex-none sm:h-64 md:h-auto md:w-[40%]">
        <DishPhoto item={item} eager className="h-full w-full md:rounded-[24px]" />
        <CloseButton onClick={onClose} className="absolute left-4 top-4 md:left-4 md:top-4" />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-6 md:gap-7 md:px-8 md:py-6">
          <div className="flex flex-col gap-2.5">
            {(item.is_signature || item.is_popular || item.is_alcoholic) && (
              <div className="flex flex-wrap gap-2">
                {(item.is_signature || item.is_popular) && (
                  <span className="label-caps rounded-full bg-guest-bg px-3 py-1.5 !text-[10px] text-guest-ink">
                    {item.is_signature ? t.signature : t.popular}
                  </span>
                )}
                {item.is_alcoholic && <span className="label-caps rounded-full bg-guest-bg px-3 py-1.5 !text-[10px]">{t.adults}</span>}
              </div>
            )}
            <div className="flex items-start justify-between gap-4">
              <h2 className="font-display text-[32px] font-medium leading-[0.98] tracking-[-0.03em] md:text-[44px]">{name}</h2>
              <span className="whitespace-nowrap pt-1 text-2xl font-semibold tabular-nums md:text-[26px]">{eur(unitPrice(item, line.size, []))}</span>
            </div>
            {desc && <p className="text-base leading-[1.7] text-guest-muted md:text-[17px]">{desc}</p>}
            <AllergenTags codes={item.allergens} large />
          </div>

          {item.sizes.length > 1 && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-3 flex items-center gap-2.5 text-[17px] font-semibold md:text-lg">
                {t.size}
                <span className="label-caps rounded-full bg-guest-ink px-2.5 py-1 !text-[9px] text-guest-card">{t.required}</span>
              </legend>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
                {item.sizes.map((s) => {
                  const on = line.size === s.code;
                  return (
                    <button
                      key={s.code}
                      role="radio"
                      aria-checked={on}
                      onClick={() => set({ size: s.code })}
                      className={`flex min-h-[60px] items-center gap-3 rounded-[18px] border px-4 transition-colors duration-300 ease-silk text-left ${
                        on ? "border-guest-ink bg-guest-bg" : "border-guest-line bg-guest-card"
                      }`}
                    >
                      <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-full border-2 ${on ? "border-guest-ink" : "border-guest-faint"}`}>
                        {on && <span className="h-3 w-3 rounded-full bg-guest-ink" />}
                      </span>
                      <span className="flex-1 text-lg font-semibold">{s.code}</span>
                      {showSizePrices && <span className="text-base text-guest-muted">{eur(s.price)}</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          {(item.option_groups ?? []).map((g) => {
            const single = g.max === 1;
            const unmet = missing.some((m) => m.group === g.id);
            return (
              <fieldset key={g.id} className="flex flex-col">
                <legend className="mb-3 flex flex-wrap items-center gap-2.5 text-[17px] font-semibold md:text-lg">
                  {itemName(g, lang)}
                  {g.required ? (
                    <span className={`label-caps rounded-full px-2.5 py-1 !text-[9px] text-guest-card ${unmet ? "bg-status-alert" : "bg-guest-ink"}`}>{t.required}</span>
                  ) : (
                    <span className="text-base font-normal text-guest-muted">{t.optionalTag}</span>
                  )}
                  {g.max > 1 && <span className="text-base font-normal text-guest-muted">· {t.upTo(g.max)}</span>}
                </legend>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {g.options.map((o) => {
                    const on = optionIds.includes(o.id);
                    return (
                      <button
                        key={o.id}
                        role={single ? "radio" : "checkbox"}
                        aria-checked={on}
                        onClick={() => set({ optionIds: toggleOption(item, optionIds, g.id, o.id) })}
                        className={`flex min-h-[60px] items-center gap-3 rounded-[18px] border px-4 transition-colors duration-300 ease-silk ${
                          on ? "border-guest-ink bg-guest-bg" : "border-guest-line bg-guest-card"
                        }`}
                      >
                        <span
                          className={`flex h-6 w-6 flex-none items-center justify-center border-2 ${single ? "rounded-full" : "rounded-md"} ${
                            on ? (single ? "border-guest-ink" : "border-guest-ink bg-guest-ink text-white") : "border-guest-faint"
                          }`}
                        >
                          {on && (single ? <span className="h-3 w-3 rounded-full bg-guest-ink" /> : <Icon.Check size={15} />)}
                        </span>
                        <span className="flex-1 text-left text-lg font-semibold">{itemName(o, lang)}</span>
                        {o.price > 0 && <span className="whitespace-nowrap text-base text-guest-muted">+{eur(o.price)}</span>}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}

          {item.addons.length > 0 && (
            <fieldset className="flex flex-col">
              <legend className="mb-3 flex items-baseline gap-2.5 text-[17px] font-semibold md:text-lg">
                {t.addons} <span className="text-base font-normal text-guest-muted">{t.optionalTag}</span>
              </legend>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {item.addons.map((a) => {
                  const on = line.addonIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => set({ addonIds: toggle(line.addonIds, a.id) })}
                      className={`flex min-h-[60px] items-center gap-3 rounded-[18px] border px-4 transition-colors duration-300 ease-silk ${
                        on ? "border-guest-ink bg-guest-bg" : "border-guest-line bg-guest-card"
                      }`}
                    >
                      <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-md border-2 ${on ? "border-guest-ink bg-guest-ink text-white" : "border-guest-faint"}`}>
                        {on && <Icon.Check size={15} />}
                      </span>
                      <span className="flex-1 text-left text-lg font-semibold">{itemName(a, lang)}</span>
                      <span className="whitespace-nowrap text-base text-guest-muted">{a.price > 0 ? `+${eur(a.price)}` : t.free}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          <div className="flex flex-col gap-3">
            <label htmlFor="dish-note" className="text-[17px] font-semibold md:text-lg">
              {t.noteLabel} <span className="text-base font-normal text-guest-muted">{t.optionalTag}</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {NOTE_CHIPS.map((c) => {
                const on = line.chips.includes(c.id);
                return (
                  <button
                    key={c.id}
                    onClick={() => set({ chips: toggle(line.chips, c.id) })}
                    aria-pressed={on}
                    className={`h-11 rounded-full border px-4 text-[15px] font-semibold ${
                      on ? "border-guest-ink bg-guest-ink text-guest-card" : "border-guest-line bg-guest-card"
                    }`}
                  >
                    {c[lang]}
                  </button>
                );
              })}
            </div>
            <input
              id="dish-note"
              type="text"
              maxLength={120}
              value={line.note}
              onChange={(e) => set({ note: e.target.value })}
              placeholder={t.notePlaceholder}
              className="h-14 rounded-full border border-guest-line bg-guest-card px-5 text-[17px] outline-none transition-colors focus:border-guest-ink"
            />
          </div>
        </div>

        <div
          className="flex flex-none items-center gap-3 px-5 pt-3 md:gap-4 md:px-8 md:pb-4 md:pt-4"
          style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
        >
          <Stepper value={line.qty} onChange={(qty) => set({ qty: Math.max(1, qty) })} />
          <button
            onClick={() => onConfirm(line)}
            disabled={(item.sizes.length > 0 && !line.size) || missing.length > 0}
            className={`${primaryBtn} h-16 min-w-0 flex-1 justify-between px-5 md:px-7`}
          >
            <span className="truncate text-[17px] md:text-lg">{editing ? t.saveChanges : t.addToOrder}</span>
            <span className="text-xl tabular-nums md:text-[21px]">{eur(total)}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
