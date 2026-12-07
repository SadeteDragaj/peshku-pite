/* Welcome / idle screen: the restaurant, the table number, and one way in.
 * Landscape tablet: cover photo left, text right. Phone portrait: photo on top. */

import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTablet } from "./store";
import { localized } from "./theme";
import type { MenuItem } from "./types";
import { CallWaiterButton, DishPhoto, Icon, LangToggle, PoweredBy, RestaurantMark, primaryBtn, useGuestTexts, useRestaurant, useT } from "./ui";

const ROTATE_MS = 5000;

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
    <div className="flex h-full flex-col bg-guest-bg md:flex-row">
      {/* Photo side */}
      <div className="relative h-[30dvh] flex-none overflow-hidden bg-[#ECE7DF] md:h-full md:w-[47.5%]">
        {slides === 0 && <div className="photo-stripes absolute inset-0" />}
        {cover && (
          <div
            className={`absolute inset-0 bg-cover bg-center transition-opacity duration-1000 ${slide === 0 ? "opacity-100" : "opacity-0"}`}
            style={{ backgroundImage: `url(${cover})` }}
          />
        )}
        {dishes.map((d, i) => (
          <DishPhoto
            key={d.id}
            item={d}
            className={`!absolute inset-0 transition-opacity duration-1000 ${slide === i + (cover ? 1 : 0) ? "opacity-100" : "opacity-0"}`}
          />
        ))}
        {slides > 1 && (
          <span className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2" aria-hidden="true">
            {Array.from({ length: slides }, (_, i) => (
              <span key={i} className={`h-1.5 rounded-full ${i === slide ? "w-7 bg-white" : "w-1.5 bg-white/60"}`} />
            ))}
          </span>
        )}
      </div>

      {/* Text side */}
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-6 pt-5 md:gap-6 md:px-12 md:py-8 lg:px-[52px]">
        <div className="flex justify-end">
          <LangToggle />
        </div>
        <div className="flex flex-1 flex-col justify-center gap-4 md:gap-6">
          <RestaurantMark size={64} className="md:hidden" />
          <RestaurantMark size={88} className="hidden md:flex" />
          <div className="flex flex-col gap-2 md:gap-3">
            <span className="text-sm font-bold uppercase tracking-[0.12em] text-guest-muted md:text-base">{t.welcomeTo}</span>
            <h1 className="font-display text-[36px] font-bold leading-[1.04] tracking-tight md:text-[52px]">
              {restaurant?.name}
            </h1>
            {intro && <p className="max-w-[520px] text-[17px] leading-normal text-guest-muted md:text-xl">{intro}</p>}
          </div>
          <span className="flex items-baseline gap-4 self-start rounded-2xl border border-guest-line bg-guest-card px-6 py-2.5 md:py-3.5">
            <span className="text-lg text-guest-muted md:text-xl">{t.table}</span>
            <span className="font-display text-[40px] font-bold leading-none md:text-[44px]">{tableNumber}</span>
          </span>
          <button
            onClick={() => navigate("menu")}
            className={`${primaryBtn} h-16 self-stretch px-8 text-xl md:h-[72px] md:max-w-[400px] md:text-[22px]`}
          >
            {t.seeMenu} <Icon.Arrow size={24} />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CallWaiterButton className="h-14 px-5 text-lg md:h-[58px] md:px-6" />
          <PoweredBy className="md:text-base" />
        </div>
      </div>
    </div>
  );
}
