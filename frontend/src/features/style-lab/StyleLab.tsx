/* /:slug/style-lab – the guest tablet menu (landscape) in three design directions, with the real
 * menu and photos. ?d=a|b|c picks one, &brand=1 re-themes it with the tenant's colours, font and
 * logo, ?compare=1 shows all three side by side, &bare=1 drops the toolbar (used by compare),
 * &full=1 fills the screen (open it on a real tablet). The cart is local: nothing is ordered. */

import "@fontsource/cormorant-garamond/300.css";
import "@fontsource/cormorant-garamond/400.css";
import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/cormorant-garamond/400-italic.css";
import "@fontsource/cormorant-garamond/500-italic.css";
import "@fontsource-variable/manrope";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "@fontsource-variable/inter";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { useTenant } from "../../lib/tenantConfig";
import { loadFont } from "../tablet/fonts";
import type { Category, Lang } from "../tablet/types";
import DarkElegance from "./DarkElegance";
import ModernEditorial from "./ModernEditorial";
import QuietLuxury from "./QuietLuxury";
import { DIRECTIONS, LabStyles, tokenVars, tokensFor, useLabCart, type Direction } from "./shared";

const W = 1180;
const H = 820;
const SCREENS = { a: QuietLuxury, b: DarkElegance, c: ModernEditorial } as const;

const isDirection = (v: string | null): v is Direction => v === "a" || v === "b" || v === "c";

export default function StyleLab() {
  const { slug = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { config } = useTenant();
  const [menu, setMenu] = useState<Category[] | null>(null);
  const [error, setError] = useState(false);
  const [lang, setLang] = useState<Lang>("sq");
  const cart = useLabCart();

  const d: Direction = isDirection(params.get("d")) ? (params.get("d") as Direction) : "a";
  const branded = params.get("brand") === "1";
  const bare = params.get("bare") === "1";
  const full = params.get("full") === "1";
  const compare = params.get("compare") === "1";

  const set = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    if (compare) return;
    api.get<Category[]>(`/guest/${encodeURIComponent(slug)}/menu`).then(setMenu, () => setError(true));
  }, [slug, compare]);
  useEffect(() => {
    if (branded) loadFont(config?.font_family);
  }, [branded, config?.font_family]);
  useEffect(() => {
    document.title = "Style lab · Tablio";
  }, []);

  if (compare) return <Compare slug={slug} branded={branded} onBranded={(v) => set("brand", v ? "1" : null)} onPick={(k) => setParams({ d: k, ...(branded ? { brand: "1" } : {}) })} />;

  const tokens = tokensFor(d, config, branded);
  const Screen = SCREENS[d];
  const name = config?.name ?? "";

  const screen = (
    <div className="h-full w-full" style={tokenVars(tokens)}>
      {menu ? (
        <Screen menu={menu.filter((c) => c.items.length)} restaurantName={name} tokens={tokens} lang={lang} onLang={setLang} cart={cart} />
      ) : (
        <div className="flex h-full items-center justify-center text-sm opacity-60" role="status">
          {error ? "Menyja nuk u ngarkua." : "Duke u ngarkuar…"}
        </div>
      )}
    </div>
  );

  if (full) {
    return (
      <div className="relative h-dvh w-screen overflow-hidden">
        <LabStyles />
        {screen}
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-[#1b1a19] text-[#efe8dc]">
      <LabStyles />
      {!bare && <Toolbar d={d} branded={branded} onPick={(k) => set("d", k)} onBranded={(v) => set("brand", v ? "1" : null)} onCompare={() => set("compare", "1")} slug={slug} />}
      <Stage padded={!bare}>{screen}</Stage>
    </div>
  );
}

/** The 1180×820 landscape tablet, scaled down to fit the window (never up). */
function Stage({ children, padded }: { children: React.ReactNode; padded: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const pad = padded ? 48 : 0;
      setScale(Math.min(1, (el.clientWidth - pad) / W, (el.clientHeight - pad) / H));
    };
    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [padded]);
  return (
    <div ref={box} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      <div style={{ width: W * scale, height: H * scale }}>
        <div
          data-testid="lab-stage"
          className={`relative overflow-hidden ${padded ? "rounded-[18px] shadow-[0_40px_120px_-30px_rgba(0,0,0,.8)] ring-1 ring-white/10" : ""}`}
          style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "top left" }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function Toolbar({
  d,
  branded,
  onPick,
  onBranded,
  onCompare,
  slug,
}: {
  d: Direction;
  branded: boolean;
  onPick: (d: Direction) => void;
  onBranded: (v: boolean) => void;
  onCompare: () => void;
  slug: string;
}) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-3 px-6 py-3 text-[13px]" style={{ fontFamily: "'Inter Variable', system-ui, sans-serif" }}>
      <span className="mr-2 font-semibold tracking-wide text-white/50">STYLE LAB</span>
      <div className="flex rounded-full bg-white/5 p-1" role="tablist" aria-label="Direction">
        {DIRECTIONS.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={d === x.key}
            onClick={() => onPick(x.key)}
            title={x.line}
            className={`h-9 rounded-full px-4 font-medium transition-colors ${d === x.key ? "bg-[#efe8dc] text-[#1b1a19]" : "text-white/70 hover:text-white"}`}
          >
            {x.key.toUpperCase()} · {x.name}
          </button>
        ))}
      </div>
      <label className="ml-2 flex cursor-pointer items-center gap-2 text-white/80">
        <input type="checkbox" checked={branded} onChange={(e) => onBranded(e.target.checked)} className="h-4 w-4 accent-[#c39a6b]" />
        With the restaurant's branding
      </label>
      <span className="flex-1" />
      <button type="button" onClick={onCompare} className="h-9 rounded-full px-4 text-white/80 ring-1 ring-white/15 hover:text-white">
        Compare all three
      </button>
      <a href={`/${slug}/style-lab?d=${d}${branded ? "&brand=1" : ""}&full=1`} className="h-9 rounded-full px-4 leading-9 text-white/80 ring-1 ring-white/15 hover:text-white">
        Full screen
      </a>
    </header>
  );
}

function Compare({ slug, branded, onBranded, onPick }: { slug: string; branded: boolean; onBranded: (v: boolean) => void; onPick: (d: Direction) => void }) {
  return (
    <div className="flex min-h-dvh flex-col gap-4 bg-[#1b1a19] p-6 text-[#efe8dc]" style={{ fontFamily: "'Inter Variable', system-ui, sans-serif" }}>
      <div className="flex items-center gap-4 text-[13px]">
        <span className="font-semibold tracking-wide text-white/50">STYLE LAB · COMPARE</span>
        <label className="flex cursor-pointer items-center gap-2 text-white/80">
          <input type="checkbox" checked={branded} onChange={(e) => onBranded(e.target.checked)} className="h-4 w-4 accent-[#c39a6b]" />
          With the restaurant's branding
        </label>
      </div>
      <div className="grid flex-1 grid-cols-1 gap-6 xl:grid-cols-3">
        {DIRECTIONS.map((x) => (
          <figure key={x.key} className="flex flex-col gap-3">
            <div className="relative aspect-[1180/820] w-full overflow-hidden rounded-[14px] ring-1 ring-white/10">
              <iframe
                title={x.name}
                src={`/${slug}/style-lab?d=${x.key}&bare=1${branded ? "&brand=1" : ""}`}
                className="absolute inset-0 h-full w-full border-0"
              />
            </div>
            <figcaption className="flex items-center justify-between">
              <span>
                <span className="block text-[15px] font-semibold">
                  {x.key.toUpperCase()} · {x.name}
                </span>
                <span className="text-[13px] text-white/50">{x.line}</span>
              </span>
              <button type="button" onClick={() => onPick(x.key)} className="h-9 rounded-full px-4 text-[13px] ring-1 ring-white/15 hover:bg-white/5">
                Open
              </button>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
