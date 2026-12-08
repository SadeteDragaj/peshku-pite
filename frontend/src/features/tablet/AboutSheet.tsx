/* About the restaurant: everything comes from its branding; facts it hasn't filled in are left out. */

import type { ReactNode } from "react";
import { useTablet } from "./store";
import { localized } from "./theme";
import { CloseButton, Icon, Modal, RestaurantMark, primaryBtn, useGuestTexts, useRestaurant, useT } from "./ui";

export default function AboutSheet() {
  const t = useT();
  const lang = useTablet((s) => s.lang);
  const restaurant = useRestaurant();
  const b = useGuestTexts();
  const close = () => useTablet.getState().setPanel(null);
  const text = localized(b.about, lang) || localized(b.intro, lang);
  const facts = [
    { icon: <Icon.Clock size={24} />, label: t.hours, value: localized(b.hours, lang) },
    { icon: <Icon.Pin size={24} />, label: t.address, value: b.address },
    { icon: <Icon.Instagram size={24} />, label: "Instagram", value: b.instagram ? `@${b.instagram.replace(/^@/, "")}` : "" },
    { icon: <Icon.Glass size={24} />, label: t.onMenu, value: localized(b.highlights, lang) },
  ].filter((f) => f.value);

  return (
    <Modal label={t.about} onClose={close} className="flex sm:w-[min(1060px,calc(100vw-32px))] md:h-[min(688px,calc(100dvh-32px))]">
      {restaurant?.cover_image_url && (
        <div
          className="hidden w-[36%] flex-none bg-cover bg-center md:block"
          style={{ backgroundImage: `url(${restaurant.cover_image_url})` }}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-4 px-5 py-5 md:gap-6 md:px-10 md:py-9">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <RestaurantMark size={56} />
            <div className="flex flex-col gap-0.5">
              <h2 className="font-display text-[28px] font-medium leading-none tracking-[-0.02em] md:text-[36px]">{restaurant?.name}</h2>
              {b.tagline && <span className="text-lg text-guest-muted">{b.tagline}</span>}
            </div>
          </div>
          <CloseButton onClick={close} />
        </div>
        {text && <p className="text-[17px] leading-relaxed text-guest-ink md:text-lg">{text}</p>}
        {facts.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {facts.map((f) => (
              <Fact key={f.label} {...f} />
            ))}
          </div>
        )}
        <div className="flex-1" />
        <button onClick={close} className={`${primaryBtn} h-[60px] px-7 text-lg sm:self-start`}>
          {t.backToMenu}
        </button>
      </div>
    </Modal>
  );
}

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-[18px] bg-guest-bg p-4">
      <span className="text-guest-muted">{icon}</span>
      <span className="text-sm text-guest-muted">{label}</span>
      <span className="whitespace-pre-line text-[17px] font-semibold leading-snug">{value}</span>
    </div>
  );
}
