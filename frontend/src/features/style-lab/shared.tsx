/* Style lab – three design directions for the guest menu, side by side. A preview only: its cart
 * lives here and nothing is sent to the kitchen. Delete this folder once a direction is chosen. */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { TenantConfig } from "../../lib/tenantConfig";
import { fromPrice, isOrderable, itemDesc, itemName } from "../tablet/pricing";
import type { Category, Lang, MenuItem } from "../tablet/types";

export type Direction = "a" | "b" | "c";

export const DIRECTIONS: { key: Direction; name: string; line: string }[] = [
  { key: "a", name: "Quiet Luxury", line: "Ivory, espresso, champagne gold" },
  { key: "b", name: "Dark Elegance", line: "Near-black, warm white, copper" },
  { key: "c", name: "Modern Editorial", line: "Stone, sand, deep olive" },
];

/* ------------------------------------------------------------------ fonts & tokens */

const CORMORANT = "'Cormorant Garamond', 'Fraunces Variable', Georgia, serif";
const FRAUNCES = "'Fraunces Variable', Georgia, serif";
const MANROPE = "'Manrope Variable', 'Inter Variable', system-ui, sans-serif";
const INTER = "'Inter Variable', system-ui, sans-serif";

export interface Tokens {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  accentInk: string;
  /** The solid "main action" fill (A: espresso, B: accent, C: olive) */
  action: string;
  actionInk: string;
  display: string;
  body: string;
  /** Logo shown (branding on) */
  logo: string;
}

const BASE: Record<Direction, Omit<Tokens, "logo">> = {
  a: {
    bg: "#F7F3EC",
    surface: "#FBF8F3",
    text: "#2B211C",
    muted: "#7A6D63",
    line: "rgba(43,33,28,0.14)",
    accent: "#B8975A",
    accentInk: "#2B211C",
    action: "#2B211C",
    actionInk: "#F7F3EC",
    display: CORMORANT,
    body: MANROPE,
  },
  b: {
    bg: "#0F0F0F",
    surface: "rgba(255,255,255,0.05)",
    text: "#EFE8DC",
    muted: "#A39B8F",
    line: "rgba(239,232,220,0.12)",
    accent: "#C39A6B",
    accentInk: "#14110E",
    action: "#C39A6B",
    actionInk: "#14110E",
    display: CORMORANT,
    body: INTER,
  },
  c: {
    bg: "#EDE8E1",
    surface: "#F8F5F0",
    text: "#26291F",
    muted: "#6F6A61",
    line: "#D8CFC4",
    accent: "#3F4A3A",
    accentInk: "#F8F5F0",
    action: "#3F4A3A",
    actionInk: "#F8F5F0",
    display: FRAUNCES,
    body: MANROPE,
  },
};

/** The direction's palette, or – branding on – re-themed with the tenant's colours, font and logo. */
export function tokensFor(dir: Direction, config: TenantConfig | null, branded: boolean): Tokens {
  const base = BASE[dir];
  if (!branded || !config) return { ...base, logo: "" };
  const font = config.font_stack || base.display;
  const logo = config.logo_url;
  if (dir === "a") {
    // Ivory stays; the tenant's primary becomes the ink, its accent the quiet highlight
    return { ...base, text: config.primary_color, action: config.primary_color, accent: config.accent_color, accentInk: config.accent_ink, display: font, logo };
  }
  if (dir === "b") {
    // Night stays; the tenant's accent glows against it
    return { ...base, accent: config.accent_color, accentInk: config.accent_ink, action: config.accent_color, actionInk: config.accent_ink, display: font, logo };
  }
  // C: the tenant's primary takes the olive's place, its accent the small highlights
  return { ...base, text: config.primary_color, action: config.primary_color, accent: config.accent_color, accentInk: config.accent_ink, display: font, logo };
}

export const tokenVars = (t: Tokens) =>
  ({
    "--lx-bg": t.bg,
    "--lx-surface": t.surface,
    "--lx-text": t.text,
    "--lx-muted": t.muted,
    "--lx-line": t.line,
    "--lx-accent": t.accent,
    "--lx-accent-ink": t.accentInk,
    "--lx-action": t.action,
    "--lx-action-ink": t.actionInk,
    "--lx-display": t.display,
    "--lx-body": t.body,
    background: t.bg,
    color: t.text,
    fontFamily: t.body,
  }) as CSSProperties;

/* ------------------------------------------------------------------ words */

const WORDS = {
  sq: {
    menu: "Menyja",
    table: "Tavolina",
    order: "Porosia",
    yourOrder: "Porosia juaj",
    add: "Shto",
    addToOrder: "Shto në porosi",
    added: "U shtua",
    soon: "Së shpejti",
    from: "nga",
    dishes: (n: number) => `${n} ${n === 1 ? "pjatë" : "pjata"}`,
    empty: "Ende asgjë – zgjidhni nga menyja.",
    send: "Dërgo në kuzhinë",
    preview: "Parapamje – nuk dërgohet",
    size: "Madhësia",
    quantity: "Sasia",
    signature: "E shtëpisë",
    popular: "Më e kërkuara",
    close: "Mbyll",
    total: "Gjithsej",
    waiter: "Thirr kamarierin",
    bill: "Llogaria",
    discover: "Zbulo",
  },
  en: {
    menu: "Menu",
    table: "Table",
    order: "Order",
    yourOrder: "Your order",
    add: "Add",
    addToOrder: "Add to order",
    added: "Added",
    soon: "Coming soon",
    from: "from",
    dishes: (n: number) => `${n} ${n === 1 ? "dish" : "dishes"}`,
    empty: "Nothing yet – choose from the menu.",
    send: "Send to kitchen",
    preview: "Preview – not sent",
    size: "Size",
    quantity: "Quantity",
    signature: "House signature",
    popular: "Most loved",
    close: "Close",
    total: "Total",
    waiter: "Call waiter",
    bill: "Bill",
    discover: "Discover",
  },
};
export type Words = (typeof WORDS)["sq"];
export const words = (lang: Lang): Words => WORDS[lang];

export const money = (n: number) => `€${n.toFixed(2)}`;
export const nameOf = itemName;
export const descOf = itemDesc;
export const catName = (c: Category, lang: Lang) => (lang === "en" && c.name_en ? c.name_en : c.name);
export const priceLabel = (item: MenuItem, w: Words) =>
  isOrderable(item) ? `${item.sizes.length > 1 ? `${w.from} ` : ""}${money(fromPrice(item))}` : w.soon;

/** The dish a category leads with: one that can be ordered and has a photo – signature, then popular, then first. */
export function featuredOf(c: Category | undefined): MenuItem | undefined {
  const items = c?.items ?? [];
  const best = items.filter((i) => i.image_url && isOrderable(i));
  const withPhoto = best.length ? best : items.filter((i) => i.image_url);
  return withPhoto.find((i) => i.is_signature) ?? withPhoto.find((i) => i.is_popular) ?? withPhoto[0] ?? items[0];
}

/* ------------------------------------------------------------------ preview cart */

export interface LabLine {
  key: string;
  item: MenuItem;
  size: string;
  qty: number;
}

export const unitOf = (item: MenuItem, size: string) =>
  item.sizes.length ? (item.sizes.find((s) => s.code === size)?.price ?? fromPrice(item)) : item.price;

export function useLabCart() {
  const [lines, setLines] = useState<LabLine[]>([]);
  const add = useCallback((item: MenuItem, size = item.sizes[0]?.code ?? "", qty = 1) => {
    setLines((ls) => {
      const key = `${item.id}:${size}`;
      const found = ls.find((l) => l.key === key);
      return found ? ls.map((l) => (l.key === key ? { ...l, qty: l.qty + qty } : l)) : [...ls, { key, item, size, qty }];
    });
  }, []);
  const setQty = useCallback(
    (key: string, qty: number) => setLines((ls) => (qty <= 0 ? ls.filter((l) => l.key !== key) : ls.map((l) => (l.key === key ? { ...l, qty } : l)))),
    [],
  );
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + unitOf(l.item, l.size) * l.qty, 0);
  return { lines, add, setQty, count, total };
}
export type LabCart = ReturnType<typeof useLabCart>;

/* ------------------------------------------------------------------ photography */

const FOOD = [
  ["#C98B4A", "#E7C27D", "#6E8B4E"], // golden fried, herbs
  ["#B5523B", "#E39A5B", "#F3E0B5"], // tomato, paprika, cream
  ["#8A6A3F", "#D6B37A", "#4F6B3A"], // roasted, olive
  ["#D9A441", "#F2D7A0", "#A33C2C"], // citrus, chili
];

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** A plated dish drawn in gradients – for dishes with no photo yet (never grey stripes). */
export function PlatedPlaceholder({ seed, dark = false, className = "" }: { seed: string; dark?: boolean; className?: string }) {
  const h = hash(seed);
  const [a, b, c] = FOOD[h % FOOD.length];
  const ox = 44 + (h % 12);
  const oy = 46 + ((h >> 3) % 10);
  const table = dark
    ? "radial-gradient(120% 90% at 50% 40%, #2A2520 0%, #141210 60%, #0B0A09 100%)"
    : "radial-gradient(120% 90% at 50% 35%, #EFE6D8 0%, #D9CBB6 70%, #C9B79E 100%)";
  return (
    <div
      aria-hidden="true"
      className={`absolute inset-0 ${className}`}
      style={{
        background: [
          `radial-gradient(9% 7% at ${ox + 14}% ${oy - 12}%, ${c} 0 55%, transparent 60%)`,
          `radial-gradient(6% 5% at ${ox - 16}% ${oy + 10}%, ${c} 0 50%, transparent 58%)`,
          `radial-gradient(18% 13% at ${ox}% ${oy}%, ${a} 0 45%, ${b} 70%, transparent 74%)`,
          `radial-gradient(26% 20% at ${ox + 6}% ${oy + 4}%, ${b}88 0 50%, transparent 72%)`,
          "radial-gradient(36% 30% at 50% 50%, #FFFFFF 0 66%, #EEE9E1 70% 78%, transparent 80%)",
          "radial-gradient(40% 34% at 52% 56%, rgba(0,0,0,.28) 0 60%, transparent 80%)",
          table,
        ].join(", "),
      }}
    />
  );
}

/** Food photo that fades in slowly; a plated placeholder when there is none (or it fails). */
export function Photo({
  item,
  dark = false,
  eager = false,
  className = "",
  imgClass = "",
  style,
}: {
  item: MenuItem;
  dark?: boolean;
  eager?: boolean;
  className?: string;
  imgClass?: string;
  style?: CSSProperties;
}) {
  const [state, setState] = useState<"loading" | "ok" | "error">(item.image_url ? "loading" : "error");
  useEffect(() => setState(item.image_url ? "loading" : "error"), [item.image_url]);
  return (
    <div className={`${/\b(absolute|fixed)\b/.test(className) ? "" : "relative "}overflow-hidden ${className}`} style={style}>
      <PlatedPlaceholder seed={item.id} dark={dark} />
      {item.image_url && state !== "error" && (
        <img
          src={item.image_url}
          alt=""
          draggable={false}
          loading={eager ? "eager" : "lazy"}
          onLoad={() => setState("ok")}
          onError={() => setState("error")}
          className={`absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-[900ms] ease-out ${
            state === "ok" ? "scale-100 opacity-100" : "scale-[1.03] opacity-0"
          } ${imgClass}`}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ motion */

export const EASE = "cubic-bezier(.22,1,.36,1)";

/** Keeps a sheet mounted while it animates out. */
export function useSheet<T>(ms = 420) {
  const [value, setValue] = useState<T | null>(null);
  const [closing, setClosing] = useState(false);
  const timer = useRef<number>();
  const open = (v: T) => {
    window.clearTimeout(timer.current);
    setClosing(false);
    setValue(v);
  };
  const close = () => {
    setClosing(true);
    timer.current = window.setTimeout(() => {
      setValue(null);
      setClosing(false);
    }, ms);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { value, closing, open, close };
}

/** A small disc flies from the tapped button into the cart; the cart then gives a soft bump. */
export function useFlyToCart() {
  const target = useRef<HTMLElement | null>(null);
  const [bump, setBump] = useState(0);
  const fly = (from: HTMLElement | null, color: string) => {
    const to = target.current;
    setTimeout(() => setBump((n) => n + 1), 560);
    if (!from || !to || typeof document.body.animate !== "function") return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const dot = document.createElement("div");
    const size = 22;
    Object.assign(dot.style, {
      position: "fixed",
      left: `${a.left + a.width / 2 - size / 2}px`,
      top: `${a.top + a.height / 2 - size / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: "999px",
      background: color,
      boxShadow: `0 6px 20px ${color}66`,
      zIndex: "100",
      pointerEvents: "none",
    });
    document.body.appendChild(dot);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    dot
      .animate(
        [
          { transform: "translate(0,0) scale(1)", opacity: 1 },
          { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 80}px) scale(.8)`, opacity: 1, offset: 0.45 },
          { transform: `translate(${dx}px, ${dy}px) scale(.35)`, opacity: 0.2 },
        ],
        { duration: 620, easing: "cubic-bezier(.45,0,.55,1)" },
      )
      .finished.finally(() => dot.remove());
  };
  return { target, bump, fly };
}

/** Lab-only keyframes and textures. */
export function LabStyles() {
  return (
    <style>{`
      @keyframes lx-fade { from { opacity: 0 } to { opacity: 1 } }
      @keyframes lx-fade-out { from { opacity: 1 } to { opacity: 0 } }
      @keyframes lx-up { from { transform: translateY(100%) } to { transform: translateY(0) } }
      @keyframes lx-down { from { transform: translateY(0) } to { transform: translateY(100%) } }
      @keyframes lx-in-right { from { transform: translateX(100%) } to { transform: translateX(0) } }
      @keyframes lx-out-right { from { transform: translateX(0) } to { transform: translateX(100%) } }
      @keyframes lx-rise { from { opacity: 0; transform: translateY(18px) scale(.985) } to { opacity: 1; transform: none } }
      @keyframes lx-sink { from { opacity: 1; transform: none } to { opacity: 0; transform: translateY(18px) scale(.985) } }
      @keyframes lx-bump { 0% { transform: scale(1) } 35% { transform: scale(1.12) } 100% { transform: scale(1) } }
      @keyframes lx-enter { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: none } }
      .lx-bump { animation: lx-bump 520ms ${EASE} }
      .lx-enter { animation: lx-enter 700ms ${EASE} both }
      .lx-scroll { scrollbar-width: none } .lx-scroll::-webkit-scrollbar { display: none }
      .lx-grain::after { content: ""; position: absolute; inset: 0; pointer-events: none; opacity: .07; mix-blend-mode: overlay;
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>"); }
      .lx-caps { font-variant-caps: all-small-caps; letter-spacing: .14em }
      .lx-label { text-transform: uppercase; letter-spacing: .22em; font-size: 11px; font-weight: 600 }
    `}</style>
  );
}

/* ------------------------------------------------------------------ thin icons */

const Svg = ({ children, size = 20 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const Thin = {
  Plus: ({ size }: { size?: number }) => <Svg size={size}><path d="M12 5v14M5 12h14" /></Svg>,
  Minus: ({ size }: { size?: number }) => <Svg size={size}><path d="M5 12h14" /></Svg>,
  Close: ({ size }: { size?: number }) => <Svg size={size}><path d="M6 6l12 12M18 6 6 18" /></Svg>,
  Bag: ({ size }: { size?: number }) => <Svg size={size}><path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2" /></Svg>,
  Bell: ({ size }: { size?: number }) => <Svg size={size}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" /></Svg>,
  Arrow: ({ size }: { size?: number }) => <Svg size={size}><path d="M5 12h14M13 6l6 6-6 6" /></Svg>,
  Check: ({ size }: { size?: number }) => <Svg size={size}><path d="M5 12.5 10 17l9-10" /></Svg>,
};

export interface DirectionProps {
  menu: Category[];
  restaurantName: string;
  tokens: Tokens;
  lang: Lang;
  onLang: (l: Lang) => void;
  cart: LabCart;
}

/* ------------------------------------------------------------------ item sheet state */

/** Size and quantity being chosen in an item sheet. */
export function useDraft(item: MenuItem | null) {
  const [size, setSize] = useState("");
  const [qty, setQty] = useState(1);
  useEffect(() => {
    setSize(item?.sizes[0]?.code ?? "");
    setQty(1);
  }, [item]);
  const unit = item ? unitOf(item, size) : 0;
  return { size, setSize, qty, setQty, total: unit * qty, orderable: !!item && isOrderable(item) };
}

/** Badges a dish earns: house signature first. */
export const badgeOf = (item: MenuItem, w: Words) => (item.is_signature ? w.signature : item.is_popular ? w.popular : "");
