/* In-room dining: the whole menu, section by section, with search. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { eur, fromPrice, hasPrice, sizesDiffer } from "../tablet/pricing";
import type { MenuItem } from "../tablet/types";
import { Icon } from "../tablet/ui";
import { useHotel } from "./store";
import { servedFirst } from "./time";
import { DietInfo, PageTop, Photo, ServedHours, TabBar, Title, panel, roundBtn, useDishText, useHome, useNow, useT, useZone } from "./ui";

const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Where the guest was, so coming back from a dish doesn't start the menu over. */
let lastScroll = 0;

export default function MenuScreen() {
  const t = useT();
  const home = useHome();
  const dish = useDishText();
  const zone = useZone();
  const now = useNow();
  const [opened] = useState(Date.now); // the order of the sections stays put while reading
  const [params, setParams] = useSearchParams();
  const menu = useHotel((s) => s.menu);
  const number = useHotel((s) => s.number);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState("");
  const chips = useRef<HTMLDivElement>(null);

  const sections = useMemo(() => {
    const words = plain(query ?? "").split(/\s+/).filter(Boolean);
    const hit = (i: MenuItem) => {
      const text = plain([i.name, i.name_en, i.description, i.description_en].join(" "));
      return words.every((w) => text.includes(w));
    };
    return servedFirst(menu ?? [], opened, zone).map((c) => ({ ...c, items: c.items.filter((i) => hasPrice(i) && hit(i)) })).filter((c) => c.items.length);
  }, [menu, query, opened, zone]);

  const goTo = (id: string) => {
    const el = document.getElementById(`section-${id}`);
    if (el) document.documentElement.scrollTop += el.getBoundingClientRect().top - 72;
    setActive(id);
  };

  // Opened on a section (from the home screen), or back from a dish: start there
  const wanted = params.get("section");
  const ready = !!menu;
  useLayoutEffect(() => {
    if (!ready) return;
    if (wanted) {
      goTo(wanted);
      params.delete("section");
      setParams(params, { replace: true });
    } else document.documentElement.scrollTop = lastScroll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    const onScroll = () => {
      lastScroll = document.documentElement.scrollTop;
      const passed = [...document.querySelectorAll<HTMLElement>("[data-section]")].filter((el) => el.getBoundingClientRect().top < 140);
      setActive(passed[passed.length - 1]?.dataset.section ?? "");
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Keep the highlighted section in view in the row of sections
  useEffect(() => {
    const row = chips.current;
    const chip = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && chip) row.scrollLeft = chip.offsetLeft - 20;
  }, [active]);

  const current = active || sections[0]?.id;
  return (
    <div className="pb-[190px]">
      <PageTop
        to={home}
        right={
          <button type="button" aria-label={query === null ? t.search : t.closeSearch} onClick={() => setQuery(query === null ? "" : null)} className={roundBtn}>
            {query === null ? (
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="6" />
                <path d="M20 20l-4.5-4.5" />
              </svg>
            ) : (
              <Icon.Close size={18} />
            )}
          </button>
        }
      >
        {t.deliveringTo(number)}
      </PageTop>

      {query === null ? (
        <Title className="px-5 pt-1 text-[42px]">{t.dining}</Title>
      ) : (
        <div className="px-5 pt-1">
          <input
            autoFocus
            type="search"
            aria-label={t.search}
            placeholder={t.searchHint}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-14 w-full border-b border-guest-ink bg-transparent font-display text-[26px] placeholder:text-guest-faint focus:border-guest-accent focus:outline-none"
          />
        </div>
      )}

      {sections.length > 1 && (
        <div className="sticky top-0 z-20 mt-4 bg-guest-bg">
          <div ref={chips} className="scroll-none relative flex gap-2 overflow-x-auto px-5 py-3">
            {sections.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-current={c.id === current ? "true" : undefined}
                onClick={() => goTo(c.id)}
                className={`h-11 flex-none whitespace-nowrap rounded-pill border px-4 text-[14px] transition-colors ${
                  c.id === current ? "border-guest-ink bg-guest-ink font-medium text-guest-bg" : "border-guest-line"
                }`}
              >
                {dish.name(c)}
              </button>
            ))}
          </div>
        </div>
      )}

      {menu && !sections.length && <p className="px-5 py-10 text-[16px] text-guest-muted">{query ? t.noResults : t.menuEmpty}</p>}
      {!menu && (
        <p role="status" className="px-5 py-10 text-guest-muted">
          {t.loading}
        </p>
      )}

      {sections.map((c) => (
        <section key={c.id} id={`section-${c.id}`} data-section={c.id} className="px-5 pt-7">
          <h2 className="font-display text-[32px] font-medium leading-tight">{dish.name(c)}</h2>
          <ServedHours section={c} now={now} className="mt-1" />
          {c.items.map((i) => (i.is_signature && i.image_url ? <FeaturedDish key={i.id} item={i} /> : <DishRow key={i.id} item={i} />))}
        </section>
      ))}
      {sections.length > 0 && <p className="px-5 pt-8 text-[13px] leading-relaxed text-guest-muted">{t.allergyNote}</p>}
      <TabBar />
    </div>
  );
}

function Price({ item }: { item: MenuItem }) {
  const t = useT();
  if (!item.available) return <span className="text-guest-muted">{t.soldOut}</span>;
  return (
    <span className="font-semibold tabular-nums">
      {sizesDiffer(item) && <span className="font-normal text-guest-muted">{t.from} </span>}
      {eur(fromPrice(item))}
    </span>
  );
}

/** A signature dish with its own large photo. */
function FeaturedDish({ item }: { item: MenuItem }) {
  const home = useHome();
  const dish = useDishText();
  return (
    <Link to={`${home}/dish/${item.id}`} className={`${panel} mb-2 mt-4 block overflow-hidden ${item.available ? "" : "opacity-60"}`}>
      <Photo url={item.image_url} className="h-[230px]" />
      <div className="p-[18px]">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="font-display text-[26px] font-semibold leading-tight">{dish.name(item)}</h3>
          <Price item={item} />
        </div>
        {dish.desc(item) && <p className="mt-1.5 text-[14px] leading-relaxed text-guest-muted">{dish.desc(item)}</p>}
        <DietInfo codes={item.allergens} className="mt-2.5" />
      </div>
    </Link>
  );
}

function DishRow({ item }: { item: MenuItem }) {
  const home = useHome();
  const dish = useDishText();
  return (
    <Link to={`${home}/dish/${item.id}`} className={`flex gap-4 border-b border-guest-line py-4 last:border-b-0 ${item.available ? "" : "opacity-60"}`}>
      <div className="min-w-0 flex-1">
        <h3 className="font-display text-[22px] font-semibold leading-tight">{dish.name(item)}</h3>
        {dish.desc(item) && <p className="mt-1 text-[14px] leading-relaxed text-guest-muted">{dish.desc(item)}</p>}
        <p className="mt-2 text-[14px]">
          <Price item={item} />
        </p>
        <DietInfo codes={item.allergens} className="mt-1.5" />
      </div>
      <Photo url={item.image_url} sizes="96px" className="h-24 w-24 flex-none rounded-g-sm" />
    </Link>
  );
}
