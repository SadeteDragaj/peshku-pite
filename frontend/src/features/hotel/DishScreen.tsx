/* One dish: photo, details, choices, a note for the kitchen, quantity. Also edits a dish that is
 * already in the order (?line=…). */

import { useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { eur, isOrderable, optionProblems, round2, toggleOption, unitPrice } from "../tablet/pricing";
import type { Category, MenuItem } from "../tablet/types";
import { useHotel, type LineDraft } from "./store";
import { BottomBar, DietInfo, Dot, Label, PageTop, Photo, ServedHours, Stepper, Title, primaryBtn, quietBtn, useDishText, useHome, useNow, useT } from "./ui";

export default function DishScreen() {
  const t = useT();
  const home = useHome();
  const { itemId } = useParams();
  const [params] = useSearchParams();
  const menu = useHotel((s) => s.menu);
  const line = useHotel((s) => s.cart.find((l) => l.uid === params.get("line")));
  const category = menu?.find((c) => c.items.some((i) => i.id === itemId));
  const item = category?.items.find((i) => i.id === itemId);
  const back = line ? `${home}/review` : `${home}/menu`;

  if (!item || !category) {
    return (
      <>
        <PageTop to={back} />
        <p role="status" className="px-5 py-8 text-guest-muted">
          {menu ? t.dishGone : t.loading}
        </p>
      </>
    );
  }
  const initial: LineDraft = line
    ? { ...line, item }
    : { item, size: item.sizes.length === 1 ? item.sizes[0].code : "", addonIds: [], optionIds: [], chips: [], note: "", qty: 1 };
  return <Dish key={line?.uid ?? item.id} item={item} section={category} initial={initial} editing={line?.uid} back={back} />;
}

function Dish({
  item,
  section,
  initial,
  editing,
  back,
}: {
  item: MenuItem;
  section: Category;
  initial: LineDraft;
  editing?: string;
  back: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const now = useNow();
  const dish = useDishText();
  const addLine = useHotel((s) => s.addLine);
  const replaceLine = useHotel((s) => s.replaceLine);
  const ageOk = useHotel((s) => s.ageOk);
  const confirmAge = useHotel((s) => s.confirmAge);
  const showToast = useHotel((s) => s.showToast);
  const [size, setSize] = useState(initial.size);
  const [optionIds, setOptionIds] = useState(initial.optionIds ?? []);
  const [addonIds, setAddonIds] = useState(initial.addonIds);
  const [note, setNote] = useState(initial.note);
  const [qty, setQty] = useState(initial.qty);
  const [tried, setTried] = useState(false);
  const [askAge, setAskAge] = useState(false);

  const groups = item.option_groups ?? [];
  const missing: { id: string; name: string }[] = [
    ...(item.sizes.length && !item.sizes.some((s) => s.code === size) ? [{ id: "size", name: t.size }] : []),
    ...optionProblems(item, optionIds).map((p) => ({ id: p.group, name: dish.name(groups.find((g) => g.id === p.group)!) })),
  ];
  const orderable = isOrderable(item);

  const commit = () => {
    const line: LineDraft = { item, size, optionIds, addonIds, chips: [], note: note.trim(), qty };
    if (editing) replaceLine(editing, line);
    else {
      addLine(line);
      showToast(t.added);
    }
    navigate(back);
  };
  const submit = () => {
    if (missing.length) {
      setTried(true);
      document.getElementById(`choice-${missing[0].id}`)?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    } else if (item.is_alcoholic && !ageOk) setAskAge(true);
    else commit();
  };
  const isMissing = (id: string) => tried && missing.some((m) => m.id === id);
  const extra = (price: number) => (price > 0 ? `+ ${eur(price)}` : t.included);

  return (
    <div className="pb-[130px]">
      {item.image_url ? (
        <div className="relative">
          <Photo url={item.image_url} eager className="h-[min(360px,44vh)]" />
          <div className="absolute inset-x-0 top-0">
            <PageTop to={back} />
          </div>
        </div>
      ) : (
        <PageTop to={back} />
      )}

      <div className={`relative bg-guest-bg px-5 ${item.image_url ? "-mt-6 rounded-t-card pt-6" : "pt-2"}`}>
        <Label className="!text-guest-accent">{dish.name(section)}</Label>
        <div className="mt-1.5 flex items-baseline justify-between gap-4">
          <Title className="text-[38px]">{dish.name(item)}</Title>
          {!item.sizes.length && <span className="flex-none text-[18px] font-semibold tabular-nums">{eur(item.price)}</span>}
        </div>
        {dish.desc(item) && <p className="mt-2.5 text-[16px] leading-relaxed text-guest-muted">{dish.desc(item)}</p>}
        <ServedHours section={section} now={now} className="mt-2.5" />
        <DietInfo codes={item.allergens} className="mt-3 !text-[13px]" />

        {item.sizes.length > 0 && (
          <Choice id="size" name={t.size} hint={t.chooseOne} missing={isMissing("size")}>
            {item.sizes.map((s) => (
              <Option key={s.code} single name={s.code} price={eur(s.price)} on={size === s.code} onPick={() => setSize(s.code)} />
            ))}
          </Choice>
        )}
        {groups.map((g) => (
          <Choice
            key={g.id}
            id={g.id}
            name={dish.name(g)}
            hint={[g.required ? t.required : t.optional, g.max === 1 ? t.chooseOne : g.max > 1 ? t.chooseUpTo(g.max) : ""].filter(Boolean).join(" · ")}
            missing={isMissing(g.id)}
          >
            {g.options.map((o) => (
              <Option
                key={o.id}
                single={g.max === 1}
                name={dish.name(o)}
                price={g.options.some((x) => x.price > 0) ? extra(o.price) : ""}
                on={optionIds.includes(o.id)}
                onPick={() => setOptionIds(toggleOption(item, optionIds, g.id, o.id))}
              />
            ))}
          </Choice>
        ))}
        {item.addons.length > 0 && (
          <Choice id="extras" name={t.extras} hint={t.optional}>
            {item.addons.map((a) => (
              <Option
                key={a.id}
                name={dish.name(a)}
                price={extra(a.price)}
                on={addonIds.includes(a.id)}
                onPick={() => setAddonIds(addonIds.includes(a.id) ? addonIds.filter((x) => x !== a.id) : [...addonIds, a.id])}
              />
            ))}
          </Choice>
        )}

        <label className="mt-7 block text-[16px] font-semibold">
          {t.instructions}
          <textarea
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t.instructionsHint}
            className="mt-2 h-[92px] w-full resize-none rounded-g-sm border border-guest-line bg-guest-card p-3.5 text-[16px] font-normal placeholder:text-guest-faint focus-visible:outline focus-visible:outline-2 focus-visible:outline-guest-accent"
          />
        </label>
      </div>

      <BottomBar className="border-t border-guest-line bg-guest-card">
        {askAge ? (
          <div role="alertdialog" aria-labelledby="age-title" aria-describedby="age-body" className="px-5 py-4">
            <p id="age-title" className="font-display text-[26px] font-medium">
              {t.ageTitle}
            </p>
            <p id="age-body" className="mt-1 text-[14px] leading-relaxed text-guest-muted">
              {t.ageBody}
            </p>
            <div className="mt-4 flex gap-3">
              <button type="button" onClick={() => setAskAge(false)} className={quietBtn}>
                {t.ageNo}
              </button>
              <button
                type="button"
                onClick={() => {
                  confirmAge();
                  commit();
                }}
                className={`${primaryBtn} flex-1`}
              >
                {t.ageYes}
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3.5">
            {tried && missing.length > 0 && (
              <p role="alert" className="mb-2.5 text-[14px] text-guest-error">
                {t.pleaseChoose(missing.map((m) => m.name).join(", "))}
              </p>
            )}
            <div className="flex items-center gap-3">
              <Stepper value={qty} label={dish.name(item)} onChange={setQty} />
              <button type="button" disabled={!orderable} onClick={submit} className={`${primaryBtn} min-w-0 flex-1 !px-3`}>
                {orderable ? (
                  <>
                    <span>{editing ? t.saveChanges : t.addToOrder}</span>
                    <span className="tabular-nums">{eur(round2(unitPrice(item, size, addonIds, optionIds) * qty))}</span>
                  </>
                ) : (
                  t.soldOut
                )}
              </button>
            </div>
          </div>
        )}
      </BottomBar>
    </div>
  );
}

function Choice({ id, name, hint, missing = false, children }: { id: string; name: string; hint: string; missing?: boolean; children: ReactNode }) {
  return (
    <fieldset id={`choice-${id}`} className="mt-7">
      <legend className="flex w-full items-baseline justify-between gap-3">
        <span className="text-[16px] font-semibold">{name}</span>
        <span className={`text-[13px] ${missing ? "font-semibold text-guest-error" : "text-guest-muted"}`}>{hint}</span>
      </legend>
      <div className="mt-1">{children}</div>
    </fieldset>
  );
}

function Option({ single = false, name, price, on, onPick }: { single?: boolean; name: string; price: string; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role={single ? "radio" : "checkbox"}
      aria-checked={on}
      onClick={onPick}
      className="flex min-h-[52px] w-full items-center gap-3 border-b border-guest-line py-3 text-left text-[15px]"
    >
      {single ? (
        <Dot on={on} />
      ) : (
        <span aria-hidden="true" className={`flex h-5 w-5 flex-none items-center justify-center rounded-[5px] border-[1.5px] ${on ? "border-guest-accent bg-guest-accent text-guest-accent-ink" : "border-guest-faint"}`}>
          {on && (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12l5 5 9-10" />
            </svg>
          )}
        </span>
      )}
      <span className="flex-1">{name}</span>
      <span className="tabular-nums text-guest-muted">{price}</span>
    </button>
  );
}
