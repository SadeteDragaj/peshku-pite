/* Welcome / idle screen – an editorial cover: a large rounded photograph (the cover, then the
 * signature and popular dishes, slowly cross-fading) beside the restaurant's name set large, the
 * table number and one way in. Phone portrait: the photo on top. */

import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTablet } from "./store";
import { localized } from "./theme";
import type { MenuItem } from "./types";
import { CallWaiterButton, DishPhoto, Icon, LangToggle, PlatedPlaceholder, PoweredBy, RestaurantMark, primaryBtn, useGuestTexts, useRestaurant, useT } from "./ui";

const ROTATE_MS = 6000;

export default function AttractScreen() {
  const t = useT();
  const navigate = useNavigate();
  const lang = useTablet((s) => s.lang);
  const tableNumber = useTablet((s) => s.tableNumber);
  const menu = useTablet((s) => s.menu);
  const restaurant = useRestaurant();
  const texts = useGuestTexts();
  const intro = localized(texts.intro, lang) || texts.tagline;

  // The cover photo first; then signature and popular dishes that have a real photo
  const dishes = useMemo<MenuItem[]>(
    () =>
      (menu ?? [])
        .flatMap((c) => c.items)
        .filter((i) => i.available && i.image_url && (i.is_signature || i.is_popular))
        .slice(0, 4),
    [menu],
  );
  const cover = restaurant?.cover_image_url;
  const slides = (cover ? 1 : 0) + dishes.length;
  const [slide, setSlide] = useState(0);
  useEffect(() => {
    if (slides < 2) return;
    const id = window.setInterval(() => setSlide((s) => (s + 1) % slides), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [slides]);

  return (
    <div className="flex h-full flex-col gap-3 bg-guest-bg p-3 md:flex-row md:gap-0 md:p-4">
      {/* Photograph */}
      <div className="relative h-[34dvh] flex-none overflow-hidden rounded-[28px] bg-guest-chip shadow-soft md:h-full md:w-[52%]">
        {slides === 0 && <PlatedPlaceholder seed={restaurant?.slug ?? "tablio"} />}
        {cover && (
          <div
            className={`absolute inset-0 bg-cover bg-center transition-[opacity,transform] duration-[1600ms] ease-silk ${slide === 0 ? "scale-100 opacity-100" : "scale-[1.04] opacity-0"}`}
            style={{ backgroundImage: `url(${cover})` }}
          />
        )}
        {dishes.map((d, i) => (
          <DishPhoto
            key={d.id}
            item={d}
            eager={i === 0}
            className={`!absolute inset-0 transition-[opacity,transform] duration-[1600ms] ease-silk ${
              slide === i + (cover ? 1 : 0) ? "scale-100 opacity-100" : "scale-[1.04] opacity-0"
            }`}
          />
        ))}
        {slides > 1 && (
          <span className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2" aria-hidden="true">
            {Array.from({ length: slides }, (_, i) => (
              <span key={i} className={`h-1 rounded-full transition-all duration-700 ease-silk ${i === slide ? "w-8 bg-white" : "w-2 bg-white/60"}`} />
            ))}
          </span>
        )}
      </div>

      {/* Words */}
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-3 pt-1 md:gap-6 md:px-12 md:py-6 lg:px-14">
        <div className="flex items-center justify-between gap-3">
          <RestaurantMark size={48} />
          <LangToggle />
        </div>
        <div className="flex flex-1 flex-col justify-center gap-6 md:gap-8">
          <div className="flex flex-col gap-3 md:gap-4">
            <span className="label-caps animate-enter text-guest-muted">{t.welcomeTo}</span>
            <h1
              className="animate-enter font-display text-[44px] font-medium italic leading-[0.92] tracking-[-0.035em] md:text-[68px] lg:text-[80px]"
              style={{ animationDelay: "100ms" }}
            >
              {restaurant?.name}
            </h1>
            {intro && (
              <p className="max-w-[460px] animate-enter text-[17px] leading-relaxed text-guest-muted md:text-[19px]" style={{ animationDelay: "180ms" }}>
                {intro}
              </p>
            )}
          </div>
          <div className="flex animate-enter items-center gap-5" style={{ animationDelay: "240ms" }}>
            <span className="flex items-baseline gap-3 rounded-full bg-guest-card px-6 py-3 shadow-soft">
              <span className="label-caps text-guest-muted">{t.table}</span>
              <span className="font-display text-[34px] font-medium leading-none tabular-nums md:text-[40px]">{tableNumber}</span>
            </span>
          </div>
          <button
            onClick={() => navigate("menu")}
            className={`${primaryBtn} h-16 animate-enter justify-between self-stretch pl-8 pr-3 text-lg md:h-[72px] md:max-w-[420px] md:text-xl`}
            style={{ animationDelay: "300ms" }}
          >
            {t.seeMenu}
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-guest-accent text-guest-accent-ink md:h-12 md:w-12">
              <Icon.Arrow size={22} />
            </span>
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CallWaiterButton className="h-12 px-5 text-[15px] md:h-14 md:px-6 md:text-base" />
          <PoweredBy className="md:text-[15px]" />
        </div>
      </div>
    </div>
  );
}
