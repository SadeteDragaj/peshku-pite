/* Running tab for the table, with an even or by-item split preview. */

import { useState } from "react";
import { eur, round2 } from "./pricing";
import { hhmm } from "./StatusScreen";
import { useTablet } from "./store";
import { Link } from "react-router-dom";
import { useTenant } from "../../lib/tenantConfig";
import { BackButton, Icon, PoweredBy, RestaurantMark, TableChip, outlineBtn, primaryBtn, useRestaurant, usePath, useSentName, useT } from "./ui";

type Mode = "whole" | "even" | "items";
const LETTERS = "ABCDEF";
// Distinguishable by lightness as well as hue
const PERSON_STYLES = [
  "border-guest-ink bg-guest-ink text-guest-card",
  "border-guest-ink bg-guest-accent text-guest-accent-ink",
  "border-status-new bg-[#E2E7EC] text-[#3E5670]",
  "border-guest-warn bg-guest-warn-tint text-guest-warn",
  "border-guest-ok bg-guest-ok-tint text-guest-ok",
  "border-guest-muted bg-guest-chip text-guest-ink",
];

export default function BillScreen() {
  const t = useT();
  const tab = useTablet((s) => s.tab);
  const n = useTablet((s) => s.tableNumber);
  const billRequested = useTablet((s) => s.requests.some((r) => r.kind === "bill"));
  const setPanel = useTablet((s) => s.setPanel);
  const restaurant = useRestaurant();
  const { features } = useTenant();
  const ratings = features.ratings;
  const path = usePath();
  const sentName = useSentName();

  const [mode, setMode] = useState<Mode>("whole");
  const [people, setPeople] = useState(2);
  const [who, setWho] = useState<Record<string, number>>({});

  const orders = tab?.orders ?? [];
  const total = tab?.total ?? 0;
  const lines = orders.flatMap((o) => o.items);
  const personOf = (id: string) => (who[id] ?? 0) % people;
  const perPerson = Array.from({ length: people }, (_, p) =>
    round2(lines.filter((l) => personOf(l.id) === p).reduce((s, l) => s + l.subtotal, 0)),
  );
  // Round each share up to the cent so the shares never come out short
  const each = Math.ceil((total / people) * 100) / 100;

  return (
    <div className="flex h-full flex-col bg-guest-bg">
      <header className="flex h-[68px] flex-none items-center gap-3 px-4 md:h-[88px] md:gap-4 md:px-10">
        <BackButton to={path("status")} label={t.back} />
        <h1 className="min-w-0 flex-1 truncate font-display text-[26px] font-medium italic tracking-[-0.025em] md:text-[36px]">{t.billTitle}</h1>
        {orders[0] && (
          <span className="hidden text-[15px] text-guest-muted lg:inline">
            {t.openSince} {hhmm(orders[0].created_at)}
          </span>
        )}
        <TableChip />
      </header>
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 md:px-10 md:pb-8 lg:flex-row lg:gap-6 lg:overflow-hidden">
        {/* Receipt */}
        <section className="scroll-thin flex min-w-0 flex-none flex-col rounded-card bg-guest-card shadow-soft px-5 py-5 md:px-7 lg:flex-1 lg:overflow-y-auto">
          <div className="flex items-center gap-3 border-b border-dashed border-guest-line pb-4">
            <RestaurantMark size={44} />
            <span className="flex flex-col">
              <span className="font-display tracking-[-0.02em] text-lg font-medium">{restaurant?.name}</span>
              <span className="text-sm text-guest-muted">
                {t.billTitle} · {t.table} {n}
              </span>
            </span>
          </div>
          {orders.length === 0 && <p className="py-10 text-center text-lg text-guest-muted">{t.billEmpty}</p>}
          {orders.map((o) =>
            o.items.map((l) => (
              <div key={l.id} className="flex min-h-[52px] items-center gap-2.5 border-b border-guest-line py-1.5 md:gap-3.5">
                <span className="w-[30px] flex-none text-base font-semibold text-guest-muted">{l.quantity}×</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-base font-semibold">
                    {sentName(l)}
                    {l.size && ` · ${l.size}`}
                  </span>
                  {l.addons.length > 0 && <span className="text-sm text-guest-muted">{l.addons.map((a) => `+ ${a.name}`).join(" · ")}</span>}
                </span>
                {mode === "items" && (
                  <button
                    onClick={() => setWho({ ...who, [l.id]: (personOf(l.id) + 1) % people })}
                    aria-label={`${t.person} ${LETTERS[personOf(l.id)]}`}
                    className={`h-11 w-11 flex-none rounded-[16px] border-2 text-base font-semibold ${PERSON_STYLES[personOf(l.id)]}`}
                  >
                    {LETTERS[personOf(l.id)]}
                  </button>
                )}
                <span className="w-[72px] flex-none text-right text-base font-semibold">{eur(l.subtotal)}</span>
              </div>
            )),
          )}
          <div className="flex items-baseline justify-between pt-4">
            <span className="text-lg font-semibold">{t.total}</span>
            <span className="tabular-nums text-[36px] font-semibold tracking-tight md:text-[44px]">{eur(total)}</span>
          </div>
          <p className="pt-1 text-sm text-guest-muted">{t.vatIncluded}</p>
        </section>

        <aside className="scroll-thin flex flex-none flex-col gap-4 lg:w-[400px] lg:overflow-y-auto">
          {billRequested ? (
            <div data-testid="bill-requested" className="flex flex-col gap-2.5 rounded-card bg-guest-ink p-5 text-guest-card md:p-6">
              <span className="self-start rounded-full bg-guest-accent px-3 py-1 text-sm font-semibold text-guest-accent-ink">{t.billRequestedTag}</span>
              <span className="font-display tracking-[-0.02em] text-2xl font-medium leading-tight">{t.billComing}</span>
              <span className="text-[15px] leading-snug text-guest-card/70">{t.billPayInfo}</span>
            </div>
          ) : features.request_bill ? (
            <button onClick={() => setPanel("service")} disabled={total <= 0} className={`${primaryBtn} h-16 text-xl md:h-[72px]`}>
              <Icon.Receipt size={24} /> {t.bill}
            </button>
          ) : null}

          <div className="flex flex-col gap-3.5 rounded-card bg-guest-card shadow-soft p-4 md:p-5">
            <span className="font-semibold">{t.splitTitle}</span>
            <div role="group" className="grid grid-cols-3 gap-1 rounded-[20px] bg-guest-chip p-1">
              {(
                [
                  ["whole", t.splitWhole],
                  ["even", t.splitEven],
                  ["items", t.splitItems],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                  className={`h-12 rounded-[16px] text-[15px] font-semibold ${mode === m ? "bg-guest-ink text-guest-card" : "text-guest-ink"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === "whole" && <p className="text-[15px] text-guest-muted">{t.splitWholeBody}</p>}
            {mode !== "whole" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-base font-semibold">{t.people}</span>
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => setPeople(Math.max(2, people - 1))} aria-label={t.less} className="flex h-11 w-11 items-center justify-center rounded-[16px] bg-guest-chip">
                      <Icon.Minus size={20} />
                    </button>
                    <span className="w-10 text-center font-display tracking-[-0.02em] text-2xl font-medium">{people}</span>
                    <button onClick={() => setPeople(Math.min(6, people + 1))} aria-label={t.more} className="flex h-11 w-11 items-center justify-center rounded-[16px] bg-guest-chip">
                      <Icon.Plus size={20} />
                    </button>
                  </div>
                </div>
                {mode === "even" ? (
                  <div className="flex items-baseline justify-between border-t border-guest-line pt-3">
                    <span className="text-base text-guest-muted">{t.eachPays}</span>
                    <span className="tabular-nums text-[28px] font-semibold">{eur(each)}</span>
                  </div>
                ) : (
                  <>
                    <span className="text-sm text-guest-muted">{t.tapToAssign}</span>
                    {perPerson.map((amount, p) => (
                      <div key={p} className="flex items-center justify-between">
                        <span className="flex items-center gap-2.5 text-base font-semibold">
                          <span className={`flex h-8 w-8 items-center justify-center rounded-lg border-2 text-sm ${PERSON_STYLES[p]}`}>{LETTERS[p]}</span>
                          {t.person} {LETTERS[p]}
                        </span>
                        <span className="tabular-nums text-xl font-semibold">{eur(amount)}</span>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
          </div>

          {ratings && (
          <Link to={path("rating")} className="flex flex-col gap-2 rounded-card bg-guest-card shadow-soft p-4 md:p-5">
            <span className="font-semibold">{t.howWasIt}</span>
            <span className="flex gap-1.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((i) => (
                <Icon.Star key={i} size={32} className="text-guest-line" />
              ))}
            </span>
            <span className="text-sm text-guest-muted">{t.ratingPrivate}</span>
          </Link>
          )}

          <div className="hidden flex-1 lg:block" />
          <Link to={path()} className={`${outlineBtn} h-14 text-[17px]`}>
            {t.goodbye}
          </Link>
          <PoweredBy className="text-center" />
        </aside>
      </div>
    </div>
  );
}
