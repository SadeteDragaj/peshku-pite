/* Post-meal rating: 1–5 stars, quick tags, optional comment. */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { RATING_TAGS } from "./i18n";
import { useTablet } from "./store";
import { Icon, PoweredBy, RestaurantMark, primaryBtn, secondaryBtn, useGuestTexts, useRestaurant, usePath, useT } from "./ui";

export default function RatingScreen() {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const sendFeedback = useTablet((s) => s.sendFeedback);
  const navigate = useNavigate();
  const path = usePath();
  const restaurant = useRestaurant();
  const instagram = useGuestTexts().instagram.replace(/^@/, "");

  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  const done = () => navigate(path(), { replace: true });
  const submit = async () => {
    setState("sending");
    try {
      await sendFeedback(
        rating,
        tags.map((id) => RATING_TAGS.find((x) => x.id === id)?.sq ?? id),
        comment,
      );
      setState("sent");
      window.setTimeout(done, 2500);
    } catch {
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 bg-guest-bg text-center">
        <RestaurantMark size={160} />
        <h1 className="font-display text-5xl font-medium tracking-[-0.02em]">{t.ratingThanks}</h1>
      </div>
    );
  }

  return (
    <div className="scroll-thin flex h-full flex-col gap-5 bg-guest-bg overflow-y-auto p-4 md:gap-8 md:p-8 lg:flex-row lg:gap-14 lg:overflow-hidden lg:p-14">
      <div className="flex flex-none flex-col justify-between gap-4 lg:w-[420px]">
        <div className="flex items-center gap-2.5">
          <RestaurantMark size={48} />
          <span className="font-display tracking-[-0.02em] text-2xl font-medium">{restaurant?.name}</span>
        </div>
        <div className="flex flex-col gap-4">
          <h1 className="font-display text-[38px] font-medium leading-[.98] tracking-[-0.02em] md:text-[52px] lg:text-[64px]">{t.thanksTitle}</h1>
          <p className="text-[17px] leading-normal text-guest-muted md:text-xl">{t.thanksBody}</p>
        </div>
        <span className="hidden flex-col gap-2 text-base text-guest-muted lg:flex">
          {instagram && (
            <span>
              {t.findUs} <strong className="text-guest-ink">@{instagram}</strong>
            </span>
          )}
          <PoweredBy />
        </span>
      </div>

      <div className="flex flex-none flex-col gap-6 rounded-[28px] bg-guest-card p-5 md:gap-7 md:p-10 lg:flex-1">
        <div className="flex flex-col gap-3.5">
          <span className="text-lg font-semibold">{t.yourRating}</span>
          <div role="group" aria-label={t.yourRating} className="flex gap-2 md:gap-3">
            {[1, 2, 3, 4, 5].map((n) => {
              const on = n <= rating;
              return (
                <button
                  key={n}
                  onClick={() => setRating(n)}
                  aria-label={t.ratingOf(n)}
                  aria-pressed={n === rating}
                  className={`flex aspect-square max-w-[88px] flex-1 items-center justify-center rounded-[18px] border-2 md:h-[88px] md:w-[88px] md:flex-none md:rounded-[22px] ${
                    on ? "border-guest-ink bg-guest-accent text-guest-accent-ink" : "border-guest-line bg-guest-bg text-guest-faint"
                  }`}
                >
                  <Icon.Star size={36} filled={on} />
                </button>
              );
            })}
          </div>
          <span className="h-6 text-base font-semibold text-guest-muted">{t.verdicts[rating]}</span>
        </div>

        <div className="flex flex-col gap-3">
          <span className="text-lg font-semibold">
            {t.liked} <span className="font-normal text-guest-muted">{t.optional}</span>
          </span>
          <div className="flex flex-wrap gap-2.5">
            {RATING_TAGS.map((tag) => {
              const on = tags.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  onClick={() => setTags(on ? tags.filter((x) => x !== tag.id) : [...tags, tag.id])}
                  aria-pressed={on}
                  className={`h-12 rounded-full border-2 px-4 text-[15px] font-semibold md:h-[52px] md:px-5 md:text-base ${
                    on ? "border-guest-ink bg-guest-ink text-guest-card" : "border-guest-line bg-guest-card text-guest-ink"
                  }`}
                >
                  {tag[lang]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <label htmlFor="rating-comment" className="text-lg font-semibold">
            {t.comment} <span className="font-normal text-guest-muted">{t.optional}</span>
          </label>
          <textarea
            id="rating-comment"
            rows={3}
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t.commentPh}
            className="resize-none rounded-[20px] border border-guest-line bg-guest-bg p-4 text-[17px] outline-none focus:border-guest-ink"
          />
        </div>

        <div className="hidden flex-1 lg:block" />
        <div className="grid grid-cols-[1fr_2fr] gap-3">
          <button onClick={done} className={`${secondaryBtn} h-[60px] text-base md:h-[68px] md:text-lg`}>
            {t.skip}
          </button>
          <button onClick={submit} disabled={rating === 0 || state === "sending"} className={`${primaryBtn} h-[60px] text-lg md:h-[68px] md:text-xl`}>
            {t.sendRating}
          </button>
        </div>
      </div>
    </div>
  );
}
