/* Check your order → send it straight to the kitchen. A refused order stays in the basket with the reason. */

import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../../lib/api";
import { LineDetails } from "./LineExtras";
import { cartCount, cartTotal, eur, itemName, lineTotal } from "./pricing";
import { useTablet } from "./store";
import { BackButton, DishPhoto, Icon, Stepper, TableChip, outlineBtn, primaryBtn, usePath, useT } from "./ui";
import { useAddFlow } from "./useAddFlow";

export default function ReviewScreen() {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const cart = useTablet((s) => s.cart);
  const orderNote = useTablet((s) => s.orderNote);
  const setOrderNote = useTablet((s) => s.setOrderNote);
  const setQty = useTablet((s) => s.setQty);
  const removeLine = useTablet((s) => s.removeLine);
  const sendOrder = useTablet((s) => s.sendOrder);
  const path = usePath();
  const navigate = useNavigate();
  const { editLine, overlays } = useAddFlow();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (cart.length === 0 && !sending) return <Navigate to={path("menu")} replace />;

  const total = cartTotal(cart);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await sendOrder(); // sent, or saved on the tablet and sent when the link is back
      navigate(path("status"), { replace: true });
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409 && e.detail === "ordering_paused"
          ? t.orderingPaused
          : e instanceof ApiError && e.status === 400
            ? e.detail
            : t.errorGeneric,
      );
      setSending(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-guest-bg">
      <header className="flex h-[64px] flex-none items-center gap-3 border-b border-guest-line bg-guest-card px-3 md:h-[85px] md:gap-4 md:px-6">
        <BackButton to={path("menu")} label={t.backToMenu} />
        <h1 className="min-w-0 flex-1 truncate font-display text-xl font-bold tracking-tight md:text-[26px]">{t.reviewTitle}</h1>
        <TableChip />
      </header>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 md:p-6 lg:flex-row lg:gap-6 lg:overflow-hidden">
        <section className="scroll-thin flex min-w-0 flex-none flex-col gap-3 lg:flex-1 lg:overflow-y-auto lg:pr-1">
          {cart.map((l) => (
            <article
              key={l.uid}
              data-testid="review-line"
              className="flex flex-wrap gap-3 rounded-[20px] border border-guest-line bg-guest-card p-3 sm:flex-nowrap sm:gap-4 sm:p-4"
            >
              <DishPhoto item={l.item} className="h-[72px] w-[72px] flex-none rounded-[14px] sm:h-[88px] sm:w-[88px]" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="font-display text-[17px] font-bold sm:text-[19px]">{itemName(l.item, lang)}</span>
                <LineDetails line={l} />
                <div className="flex gap-4 pt-1 text-sm font-semibold">
                  <button onClick={() => editLine(l)} className="flex items-center gap-1.5 text-guest-muted underline-offset-2 hover:underline">
                    <Icon.Edit size={15} /> {t.edit}
                  </button>
                  <button onClick={() => removeLine(l.uid)} className="flex items-center gap-1.5 text-guest-muted underline-offset-2 hover:underline">
                    <Icon.Trash size={15} /> {t.remove}
                  </button>
                </div>
              </div>
              <div className="flex w-full items-center justify-between gap-4 sm:w-auto sm:justify-end">
                <Stepper value={l.qty} min={0} size="sm" onChange={(q) => setQty(l.uid, q)} />
                <span className="min-w-[84px] text-right font-display text-xl font-bold">{eur(lineTotal(l))}</span>
              </div>
            </article>
          ))}

          <label className="flex flex-col gap-2 rounded-[20px] border border-guest-line bg-guest-card p-4">
            <span className="text-[15px] font-bold">{t.orderNoteLabel}</span>
            <input
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder={t.orderNotePh}
              maxLength={300}
              className="h-12 rounded-xl border border-guest-line bg-guest-bg px-4 text-base outline-none focus:border-guest-ink"
            />
          </label>
        </section>

        <aside className="flex flex-none flex-col gap-4 lg:w-[380px]">
          <div className="flex flex-col gap-4 rounded-3xl border border-guest-line bg-guest-card p-5 md:p-6">
            <div className="flex justify-between text-[17px] text-guest-muted">
              <span>{t.items(cartCount(cart))}</span>
              <span>{eur(total)}</span>
            </div>
            <div className="h-px bg-guest-line" />
            <div className="flex items-baseline justify-between">
              <span className="text-lg font-bold">{t.total}</span>
              <span className="font-display text-[32px] font-bold tracking-tight md:text-[36px]">{eur(total)}</span>
            </div>
            <p className="flex gap-2.5 rounded-xl bg-guest-chip p-3.5 text-[15px] leading-snug text-guest-muted">
              <Icon.Info size={20} className="mt-px flex-none" />
              <span>{t.goesToKitchen}</span>
            </p>
          </div>

          {error && (
            <div role="alert" className="flex flex-col gap-2 rounded-[20px] border border-guest-error/30 bg-guest-error-tint p-4">
              <span className="font-bold text-guest-error">{t.orderFailedTitle}</span>
              <span className="text-[15px] text-guest-ink">{error}</span>
            </div>
          )}

          <div className="hidden flex-1 lg:block" />
          <Link to={path("menu")} className={`${outlineBtn} h-14 text-[17px]`}>
            <Icon.Plus size={20} /> {t.addSomething}
          </Link>
          <button onClick={send} disabled={sending} className={`${primaryBtn} h-[68px] text-xl md:h-[72px]`}>
            {sending ? t.sending : error ? t.retry : t.sendOrderToKitchen}
            {!sending && <Icon.Arrow size={24} />}
          </button>
        </aside>
      </div>
      {overlays}
    </div>
  );
}
