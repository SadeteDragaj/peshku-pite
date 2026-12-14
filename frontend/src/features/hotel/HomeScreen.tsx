/* Home: greeting, the order on its way, in-room dining, the menu's sections, and how to reach us. */

import { Link } from "react-router-dom";
import { toMs } from "../../lib/time";
import { useFeature, useTenant } from "../../lib/tenantConfig";
import { hasPrice } from "../tablet/pricing";
import { Icon } from "../tablet/ui";
import { textFor } from "./i18n";
import { useHotel } from "./store";
import { clock, dayName, dayPart, expectedMs, isScheduled, servedFirst, shortDate, stepOf, weekday } from "./time";
import { Brand, Label, LangSwitch, Photo, PoweredBy, TabBar, Title, panel, useDishText, useHome, useNow, useT, useZone } from "./ui";

export default function HomeScreen() {
  const t = useT();
  const home = useHome();
  const zone = useZone();
  const now = useNow();
  const dish = useDishText();
  const { config, settings } = useTenant();
  const canCall = useFeature("call_waiter");
  const lang = useHotel((s) => s.lang);
  const stay = useHotel((s) => s.stay)!;
  const menu = useHotel((s) => s.menu);
  const tab = useHotel((s) => s.tab);

  const checkout = toMs(stay.checkout_at);
  const lead = stay.delivery_lead_min;
  const open = (tab?.orders ?? []).filter((o) => stepOf(o) < 4).sort((a, b) => expectedMs(a, lead) - expectedMs(b, lead));
  const hours = textFor(settings.guest.hours, lang);
  const sections = servedFirst(menu ?? [], now, zone).map((c) => ({ ...c, items: c.items.filter(hasPrice) })).filter((c) => c.items.length);
  const photo = config?.cover_image_url || sections.flatMap((c) => c.items).find((i) => i.image_url)?.image_url || "";

  return (
    <div className="pb-[190px]">
      <header className="flex items-center justify-between gap-4 px-5 py-4">
        <Brand />
        <LangSwitch />
      </header>

      <section className="px-5 pt-4">
        <Label>
          {weekday(now, lang, zone)} · <span className="tabular-nums text-guest-ink">{clock(now, zone)}</span>
        </Label>
        <Title className="mt-3 text-[46px]">{t.greeting[dayPart(now, zone)]}</Title>
        <p className="mt-2 text-[15px] text-guest-muted">
          {stay.guest_last_name} · {t.room} {stay.room_number} · {t.stayingUntil(shortDate(checkout, lang, zone))}
        </p>
      </section>

      {open.map((o) => {
        const scheduled = isScheduled(o, now);
        return (
          <Link key={o.id} to={`${home}/status?order=${o.id}`} className="mx-5 mt-5 flex items-center gap-4 rounded-g-md bg-guest-ink p-4 text-guest-bg">
            <span className="font-display text-[30px] font-medium lining-nums leading-none tabular-nums">{clock(expectedMs(o, lead), zone)}</span>
            <span className="min-w-0 flex-1 text-[14px] leading-snug">
              <span className="block font-semibold">{scheduled ? t.headlineScheduled : t.headline[stepOf(o)]}</span>
              <span className="opacity-75">{o.deliver_at ? dayName(toMs(o.deliver_at), now, lang, t, zone) : t.expected}</span>
            </span>
            <Icon.Arrow size={20} />
          </Link>
        );
      })}

      <Link to={`${home}/menu`} className={`${panel} mx-5 mt-5 block overflow-hidden`}>
        {photo && <Photo url={photo} eager className="h-[210px]" />}
        <div className="flex items-center justify-between gap-4 p-[18px]">
          <div>
            <h2 className="font-display text-[30px] font-medium leading-tight">{t.dining}</h2>
            <p className="mt-1 text-[14px] leading-snug text-guest-muted">{t.diningSub}</p>
            <p className="mt-1 text-[14px] leading-snug text-guest-muted">{[t.asapSub(lead), hours].filter(Boolean).join(" · ")}</p>
          </div>
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-guest-accent text-guest-accent-ink">
            <Icon.Arrow size={20} />
          </span>
        </div>
      </Link>

      {sections.length > 0 && (
        <section className="mt-9 px-5">
          <h2 className="font-display text-[30px] font-medium">{t.onTheMenu}</h2>
          <nav className="mt-3 border-t border-guest-ink">
            {sections.map((c) => (
              <Link key={c.id} to={`${home}/menu?section=${c.id}`} className="flex min-h-[56px] items-baseline justify-between gap-4 border-b border-guest-line py-3.5">
                <span className="font-display text-[23px] font-medium leading-tight">{dish.name(c)}</span>
                <span className="flex-none text-[14px] tabular-nums text-guest-muted">{c.available_from ? `${c.available_from}–${c.available_to}` : c.items.length}</span>
              </Link>
            ))}
          </nav>
        </section>
      )}

      <section className="mt-9 px-5">
        <h2 className="font-display text-[30px] font-medium">{t.atYourService}</h2>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {canCall && (
            <Link to={`${home}/requests`} className={`${panel} flex min-h-[132px] flex-col justify-between p-4`}>
              <Icon.Concierge size={24} className="text-guest-accent" />
              <span>
                <span className="block font-display text-[22px] font-semibold leading-tight">{t.nav.requests}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-guest-muted">{t.requestsSub}</span>
              </span>
            </Link>
          )}
          <Link to={`${home}/stay`} className={`${panel} flex min-h-[132px] flex-col justify-between p-4`}>
            <Icon.Receipt size={24} className="text-guest-accent" />
            <span>
              <span className="block font-display text-[22px] font-semibold leading-tight">{t.myStay}</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-guest-muted">{t.staySub}</span>
            </span>
          </Link>
        </div>
      </section>

      <footer className="mt-10 px-5 text-center text-[13px] text-guest-muted">
        {settings.guest.address && <p className="mb-1.5">{settings.guest.address}</p>}
        <PoweredBy />
      </footer>
      <TabBar />
    </div>
  );
}
