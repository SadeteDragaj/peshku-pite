/* "/" – Anywhere but a restaurant's own subdomain: Tablio's brand site – a full-screen hero, a
 * serif headline and quiet sections that fade in as you scroll (the table, the kitchen, the
 * floor, each restaurant's own look). The hero is /landing/hero.jpg when that photograph
 * exists, else a table drawn in the same palette.
 * On a tenant's own subdomain: its cover photo full-screen, its name and the staff entry points
 * (and, in DEMO_MODE, the table links). Guests use the tablet on their table (/:slug/t/:number). */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { tenantPath } from "../lib/tenant";
import { useTenant, type TenantConfig } from "../lib/tenantConfig";

interface DemoTable {
  number: number;
  device_key: string;
}

export default function HomePage() {
  const { config, status } = useTenant();
  if (config) return <TenantHome config={config} />;
  return <BrandSite ready={status !== "loading"} />;
}

/* ------------------------------------------------------------------ motion */

/** Fades its children up the first time they scroll into view (at once without IntersectionObserver). */
function Reveal({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  return (
    <div
      ref={ref}
      className={`transition-[opacity,transform] duration-[1100ms] ease-silk motion-reduce:transition-none ${seen ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"} ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ the drawn table */

const FOODS = [
  ["#C98B4A", "#E7C27D", "#6E8B4E"],
  ["#B5523B", "#E39A5B", "#F3E0B5"],
  ["#8A6A3F", "#D6B37A", "#4F6B3A"],
  ["#D9A441", "#F2D7A0", "#A33C2C"],
];

function Plate({ x, y, size, food, rot = 0 }: { x: string; y: string; size: number | string; food: number; rot?: number }) {
  const [a, b, c] = FOODS[food % FOODS.length];
  return (
    <span
      aria-hidden="true"
      className="absolute rounded-full"
      style={{
        left: x,
        top: y,
        width: size,
        height: size,
        transform: `translate(-50%,-50%) rotate(${rot}deg)`,
        boxShadow: "0 30px 60px -18px rgba(0,0,0,.65), 0 8px 18px -6px rgba(0,0,0,.45)",
        background: [
          `radial-gradient(10% 10% at 66% 36%, ${c} 0 55%, transparent 62%)`,
          `radial-gradient(7% 7% at 34% 62%, ${c} 0 50%, transparent 60%)`,
          `radial-gradient(26% 22% at 48% 50%, ${a} 0 45%, ${b} 72%, transparent 76%)`,
          `radial-gradient(34% 30% at 54% 54%, ${b}77 0 50%, transparent 74%)`,
          "radial-gradient(circle at 50% 50%, #FBF8F2 0 60%, #ECE4D7 63% 70%, #F7F2EA 72%)",
        ].join(", "),
      }}
    />
  );
}

function Glass({ x, y, size }: { x: string; y: string; size: string }) {
  return (
    <span
      aria-hidden="true"
      className="absolute rounded-full"
      style={{
        left: x,
        top: y,
        width: size,
        height: size,
        transform: "translate(-50%,-50%)",
        background: "radial-gradient(circle at 40% 35%, rgba(255,255,255,.35), rgba(255,255,255,.06) 55%, rgba(255,255,255,.14) 68%, transparent 72%)",
        boxShadow: "inset 0 0 0 2px rgba(255,255,255,.18), 0 20px 40px -16px rgba(0,0,0,.6)",
      }}
    />
  );
}

/** A walnut table seen from above, laid for dinner – in place of a photograph. */
function DrawnTable() {
  const wood: CSSProperties = {
    background: [
      "radial-gradient(120% 90% at 30% 20%, rgba(255,214,160,.10), transparent 60%)",
      "repeating-linear-gradient(97deg, rgba(0,0,0,.10) 0 2px, transparent 2px 14px, rgba(255,255,255,.025) 14px 16px, transparent 16px 31px)",
      "linear-gradient(180deg, #3B2A1F 0%, #2C1F17 55%, #1E1611 100%)",
    ].join(", "),
  };
  return (
    <div className="absolute inset-0 overflow-hidden" style={wood} aria-hidden="true">
      {/* linen runner */}
      <span
        className="absolute left-[-10%] top-[38%] h-[30%] w-[120%] -rotate-[4deg]"
        style={{
          background: "repeating-linear-gradient(90deg, #E9E1D3 0 22px, #E3DACA 22px 24px)",
          boxShadow: "0 30px 60px -20px rgba(0,0,0,.6)",
          opacity: 0.92,
        }}
      />
      <Plate x="62%" y="26%" size="min(17vw, 250px)" food={1} />
      <Plate x="84%" y="54%" size="min(25vw, 360px)" food={2} rot={12} />
      <Plate x="58%" y="72%" size="min(20vw, 290px)" food={0} rot={-8} />
      <Plate x="96%" y="24%" size="min(13vw, 190px)" food={3} />
      <Plate x="36%" y="12%" size="min(10vw, 150px)" food={1} />
      <Glass x="74%" y="88%" size="min(8vw, 110px)" />
      <Glass x="76%" y="22%" size="min(6.5vw, 96px)" />
      {/* cutlery */}
      <span className="absolute left-[70%] top-[40%] h-[20%] w-[7px] rotate-[14deg] rounded-full bg-gradient-to-b from-[#D9D4CB] to-[#9C968C] shadow-lg" />
      <span className="absolute left-[71.2%] top-[41%] h-[18%] w-[6px] rotate-[14deg] rounded-full bg-gradient-to-b from-[#D9D4CB] to-[#9C968C] shadow-lg" />
      <span className="absolute inset-0" style={{ background: "radial-gradient(120% 100% at 50% 40%, transparent 40%, rgba(10,8,6,.55) 100%)" }} />
    </div>
  );
}

/** The hero photograph if one is installed (/landing/hero.jpg), over the drawn table. */
function HeroPicture() {
  const [photo, setPhoto] = useState<"loading" | "ok" | "none">("loading");
  return (
    <div className="absolute inset-0">
      <DrawnTable />
      {photo !== "none" && (
        <img
          src="/landing/hero.jpg"
          alt=""
          onLoad={() => setPhoto("ok")}
          onError={() => setPhoto("none")}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[1400ms] ease-silk ${photo === "ok" ? "opacity-100" : "opacity-0"}`}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Tablio brand site */

const mark = (
  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-tablio-card/95" aria-hidden="true">
    <span className="h-3 w-3 rounded-full bg-tablio-olive" />
  </span>
);

function BrandSite({ ready }: { ready: boolean }) {
  useEffect(() => {
    document.title = "Tablio – mikpritja, pa pritje";
  }, []);
  return (
    <div className="bg-tablio-bg text-tablio-ink">
      {/* ---------------------------------------------------------------- hero */}
      <section className="relative flex min-h-dvh flex-col overflow-hidden text-[#F6F1E8]">
        <HeroPicture />
        <div className="absolute inset-0 bg-gradient-to-t from-[rgba(20,16,12,.92)] via-[rgba(20,16,12,.45)] to-[rgba(20,16,12,.35)] md:via-[rgba(20,16,12,.2)]" />
        <div className="absolute inset-0 hidden bg-gradient-to-r from-[rgba(20,16,12,.7)] via-[rgba(20,16,12,.25)] to-transparent md:block" />
        <header className="relative z-10 flex items-center gap-3 px-6 py-6 md:px-12">
          {mark}
          <span className="font-serif text-2xl font-medium italic tracking-[-0.02em]">tablio</span>
          <span className="flex-1" />
          <nav className="hidden items-center gap-8 text-[14px] font-semibold text-[#F6F1E8]/80 md:flex">
            <a href="#tryeza" className="hover:text-[#F6F1E8]">Në tryezë</a>
            <a href="#kuzhina" className="hover:text-[#F6F1E8]">Në kuzhinë</a>
            <a href="#salla" className="hover:text-[#F6F1E8]">Në sallë</a>
          </nav>
          {ready && (
            <Link to="/login" className="ml-4 flex h-11 items-center rounded-full bg-[#F6F1E8] px-5 text-[14px] font-semibold text-tablio-ink transition-transform duration-300 ease-silk hover:scale-[1.03]">
              Hyrja e stafit
            </Link>
          )}
        </header>
        <div className="relative z-10 mt-auto px-6 pb-16 md:px-12 md:pb-24">
          <p className="label-caps animate-enter text-[#F6F1E8]/70">Për restorante që presin mirë</p>
          <h1
            className="mt-4 max-w-[900px] animate-enter font-serif text-[56px] font-medium italic leading-[0.9] tracking-[-0.035em] md:text-[104px] lg:text-[128px]"
            style={{ animationDelay: "120ms" }}
          >
            Mikpritja, pa pritje.
          </h1>
          <p className="mt-6 max-w-[540px] animate-enter text-[17px] leading-relaxed text-[#F6F1E8]/80 md:text-[19px]" style={{ animationDelay: "240ms" }}>
            Menyja në tryezë, porosia drejt në kuzhinë, kamarieri pranë mysafirit. Tablio e mban mbrëmjen të qetë – edhe kur salla është plot.
          </p>
          <div className="mt-9 flex animate-enter flex-wrap items-center gap-4" style={{ animationDelay: "360ms" }}>
            <a href="#tryeza" className="flex h-14 items-center gap-3 rounded-full bg-tablio-olive pl-7 pr-2 text-[16px] font-semibold text-tablio-olive-ink">
              Si funksionon
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F6F1E8]/15">↓</span>
            </a>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- at the table */}
      <section id="tryeza" className="mx-auto grid max-w-[1240px] gap-12 px-6 py-24 md:grid-cols-[1fr_1.15fr] md:gap-16 md:px-12 md:py-36">
        <Reveal className="flex flex-col justify-center">
          <p className="label-caps text-tablio-muted">01 · Në tryezë</p>
          <h2 className="mt-4 font-serif text-[44px] font-medium leading-[0.95] tracking-[-0.03em] md:text-[64px]">
            Një meny që <em>ngjall oreks</em>.
          </h2>
          <p className="mt-6 max-w-[460px] text-[17px] leading-relaxed text-tablio-muted">
            Fotografi të mëdha, emra të qartë, çmime që lexohen nga larg. Mysafiri zgjedh në shqip ose në anglisht, shton një shënim për kuzhinën dhe e dërgon porosinë me një prekje.
          </p>
        </Reveal>
        <Reveal delay={150} className="grid grid-cols-2 gap-4">
          {[
            ["Peshk i ditës", "€14.00", 0],
            ["Sallatë fshati", "€7.00", 2],
            ["Karkaleca në tavë", "€16.00", 1],
            ["Tartinë e shtëpisë", "€5.99", 3],
          ].map(([name, price, food], i) => (
            <div key={name as string} className={`rounded-card bg-tablio-card p-2.5 shadow-soft ${i % 2 ? "translate-y-8" : ""}`}>
              <div className="relative aspect-[4/3] overflow-hidden rounded-[18px] bg-[#2C1F17]">
                <Plate x="50%" y="52%" size="58%" food={food as number} />
              </div>
              <div className="flex items-end justify-between gap-2 px-2.5 pb-2 pt-3">
                <span className="font-serif text-[19px] font-medium leading-tight tracking-[-0.01em]">{name}</span>
                <span className="text-[15px] font-semibold tabular-nums">{price}</span>
              </div>
            </div>
          ))}
        </Reveal>
      </section>

      {/* ---------------------------------------------------------------- in the kitchen */}
      <section id="kuzhina" className="night-grain bg-kitchen-bg text-kitchen-ink">
        <div className="mx-auto grid max-w-[1240px] gap-12 px-6 py-24 md:grid-cols-[1.15fr_1fr] md:gap-16 md:px-12 md:py-36">
          <Reveal className="order-2 grid items-start gap-4 sm:grid-cols-2 md:order-1">
            {[
              { t: "T4", m: "3 min", edge: "before:bg-kitchen-new", pill: "bg-kitchen-raised", items: ["2× Peshk i ditës", "1× Sallatë fshati"], act: "Fillo përgatitjen", cls: "bg-kitchen-ink text-kitchen-bg" },
              { t: "T7", m: "11 min", edge: "before:bg-kitchen-preparing", pill: "bg-kitchen-preparing text-kitchen-bg", items: ["1× Karkaleca në tavë", "! pa qepë"], act: "Shëno gati", cls: "bg-kitchen-ready text-kitchen-bg" },
            ].map((k) => (
              <div key={k.t} className={`relative flex flex-col gap-3 overflow-hidden rounded-[20px] bg-kitchen-card p-5 pl-6 before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${k.edge}`}>
                <div className="flex items-center justify-between">
                  <span className="font-serif text-[30px] font-medium leading-none">{k.t}</span>
                  <span className={`rounded-full px-3 py-1 text-sm font-bold ${k.pill}`}>{k.m}</span>
                </div>
                {k.items.map((i) => (
                  <span key={i} className={`text-[17px] font-semibold ${i.startsWith("!") ? "text-kitchen-note" : ""}`}>
                    {i}
                  </span>
                ))}
                <span className={`mt-2 flex h-12 items-center justify-center rounded-full font-bold ${k.cls}`}>{k.act}</span>
              </div>
            ))}
          </Reveal>
          <Reveal delay={150} className="order-1 flex flex-col justify-center md:order-2">
            <p className="label-caps text-kitchen-muted">02 · Në kuzhinë</p>
            <h2 className="mt-4 font-serif text-[44px] font-medium leading-[0.95] tracking-[-0.03em] md:text-[64px]">
              Asnjë porosi <em>e humbur</em>.
            </h2>
            <p className="mt-6 max-w-[460px] text-[17px] leading-relaxed text-kitchen-muted">
              Çdo porosi del në ekranin e kuzhinës në çast – edhe kur interneti lëkundet, tableti e mban dhe e dërgon një herë, jo dy. Koha shihet me ngjyra të qeta: e verdhë kur zgjat, terrakotë kur vonon.
            </p>
          </Reveal>
        </div>
      </section>

      {/* ---------------------------------------------------------------- on the floor */}
      <section id="salla" className="mx-auto grid max-w-[1240px] gap-12 px-6 py-24 md:grid-cols-[1fr_1.15fr] md:gap-16 md:px-12 md:py-36">
        <Reveal className="flex flex-col justify-center">
          <p className="label-caps text-tablio-muted">03 · Në sallë</p>
          <h2 className="mt-4 font-serif text-[44px] font-medium leading-[0.95] tracking-[-0.03em] md:text-[64px]">
            Kamarieri <em>e di</em> para se ta thërrasin.
          </h2>
          <p className="mt-6 max-w-[460px] text-[17px] leading-relaxed text-tablio-muted">
            Harta e sallës tregon kush pret ushqimin, kush kërkon llogarinë dhe çfarë është gati për t'u çuar. Menaxheri sheh të ardhurat dhe kohët e kuzhinës live.
          </p>
        </Reveal>
        <Reveal delay={150} className="grid grid-cols-3 gap-3">
          {[
            ["1", "E lirë", "border border-tablio-line bg-tablio-card"],
            ["2", "Pret ushqimin", "bg-[#F3E6CC] text-[#8A5A12]"],
            ["3", "Ushqimi gati", "bg-status-ready text-white"],
            ["4", "Duke ngrënë", "bg-tablio-chip"],
            ["5", "Kërkon llogarinë", "border-2 border-status-bill bg-[#ECE5EE] text-[#6E5378]"],
            ["6", "E lirë", "border border-tablio-line bg-tablio-card"],
          ].map(([n, label, cls]) => (
            <div key={n} className={`flex aspect-square flex-col justify-between rounded-2xl p-4 ${cls}`}>
              <span className="font-serif text-[34px] font-medium leading-none">{n}</span>
              <span className="text-[13px] font-semibold">{label}</span>
            </div>
          ))}
        </Reveal>
      </section>

      {/* ---------------------------------------------------------------- each its own look */}
      <section className="bg-tablio-card">
        <div className="mx-auto flex max-w-[1240px] flex-col items-center px-6 py-24 text-center md:px-12 md:py-32">
          <Reveal className="flex flex-col items-center">
            <p className="label-caps text-tablio-muted">04 · Pamja juaj</p>
            <h2 className="mt-4 max-w-[820px] font-serif text-[40px] font-medium italic leading-[0.98] tracking-[-0.03em] md:text-[60px]">
              Logoja, ngjyrat dhe shkronjat e restorantit tuaj – në çdo tryezë.
            </h2>
          </Reveal>
          <Reveal delay={150} className="mt-12 flex flex-wrap justify-center gap-4">
            {[
              ["#3F4A3A", "#DFE3D6", "Fraunces"],
              ["#1F3A5F", "#E2A33B", "Outfit"],
              ["#6E2F2A", "#E8C07A", "Lora"],
            ].map(([primary, accent, font]) => (
              <div key={primary} className="flex w-[200px] flex-col gap-3 rounded-card bg-tablio-bg p-4 text-left shadow-soft">
                <span className="flex gap-2">
                  <span className="h-10 w-10 rounded-full" style={{ background: primary }} />
                  <span className="h-10 w-10 rounded-full" style={{ background: accent }} />
                </span>
                <span className="text-[15px] font-semibold">{font}</span>
                <span className="flex h-10 items-center justify-center rounded-full text-[13px] font-semibold text-white" style={{ background: primary }}>
                  Shto në porosi
                </span>
              </div>
            ))}
          </Reveal>
        </div>
      </section>

      <footer className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-4 px-6 py-10 text-[14px] text-tablio-muted md:px-12">
        <span className="font-serif text-xl font-medium italic tracking-[-0.02em] text-tablio-ink">tablio</span>
        <span>© {new Date().getFullYear()}</span>
        <span className="flex-1" />
        {ready && (
          <Link to="/login" className="font-semibold text-tablio-ink hover:underline">
            Hyrja e stafit →
          </Link>
        )}
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ a restaurant's own "/" */

function TenantHome({ config }: { config: TenantConfig }) {
  const navigate = useNavigate();
  const [tables, setTables] = useState<DemoTable[]>([]);
  useEffect(() => {
    api.get<DemoTable[]>(`/guest/${config.slug}/demo/tables`).then(setTables, () => setTables([])); // 404 outside DEMO_MODE
  }, [config.slug]);
  const menuPath = (t: DemoTable) => tenantPath(config.slug, `t/${t.number}/menu?key=${encodeURIComponent(t.device_key)}`);
  const tagline = config.settings.guest.tagline;

  return (
    <section className="relative flex min-h-dvh flex-col overflow-hidden text-[#F6F1E8]">
      {config.cover_image_url ? (
        <div className="absolute inset-0 animate-pip-fade bg-cover bg-center" style={{ backgroundImage: `url(${config.cover_image_url})` }} />
      ) : (
        <DrawnTable />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-[rgba(20,16,12,.88)] via-[rgba(20,16,12,.35)] to-[rgba(20,16,12,.25)]" />
      <div className="relative z-10 mt-auto flex flex-col gap-6 px-6 pb-14 md:px-12 md:pb-20">
        {config.logo_url && <img src={config.logo_url} alt="" className="h-20 w-20 animate-enter rounded-full object-cover shadow-lift md:h-24 md:w-24" />}
        <h1 className="animate-enter font-display text-[52px] font-medium italic leading-[0.92] tracking-[-0.035em] md:text-[96px]" style={{ animationDelay: "100ms" }}>
          {config.name}
        </h1>
        {tagline && (
          <p className="max-w-[560px] animate-enter text-[18px] leading-relaxed text-[#F6F1E8]/85 md:text-[21px]" style={{ animationDelay: "180ms" }}>
            {tagline}
          </p>
        )}

        {tables.length > 0 && (
          <div className="flex animate-enter flex-wrap items-center gap-3" style={{ animationDelay: "240ms" }}>
            <button
              onClick={() => navigate(menuPath(tables[0]))}
              className="flex h-14 items-center rounded-full bg-[color:var(--color-accent)] px-7 text-[17px] font-semibold text-[color:var(--color-accent-ink)]"
            >
              Menyja · Tavolina {tables[0].number}
            </button>
            {tables.slice(1).map((t) => (
              <button
                key={t.number}
                onClick={() => navigate(menuPath(t))}
                aria-label={`Tavolina ${t.number}`}
                className="h-12 w-12 rounded-full bg-[#F6F1E8]/15 text-[16px] font-semibold backdrop-blur-md transition-colors hover:bg-[#F6F1E8]/25"
              >
                {t.number}
              </button>
            ))}
          </div>
        )}

        <div className="flex animate-enter flex-wrap gap-2.5" style={{ animationDelay: "300ms" }}>
          {[
            ["manager", "Paneli"],
            ["waiter", "Kamarieri"],
            ["kitchen", "Kuzhina"],
          ].map(([sub, label]) => (
            <Link
              key={sub}
              to={tenantPath(config.slug, sub)}
              className="flex h-12 items-center rounded-full border border-[#F6F1E8]/30 bg-[#F6F1E8]/10 px-6 text-[15px] font-semibold backdrop-blur-md transition-colors hover:bg-[#F6F1E8]/20"
            >
              {label}
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
