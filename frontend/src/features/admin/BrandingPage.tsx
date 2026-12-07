/* Pamja e markës: name, texts, logo / cover uploads, heading font and accent colour (WCAG AA checked)
 * with a live preview of the tablet's welcome screen. Publishing sends only what changed. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { useSlug } from "../../lib/tenant";
import { STRINGS } from "../tablet/i18n";
import { FONTS, fontOf, loadFont } from "../tablet/fonts";
import { AA, DEFAULT_ACCENT, buttonContrast, contrast, initials, localized, passingShades, textOn, themeVars } from "../tablet/theme";
import type { Branding, GuestRestaurant, Lang } from "../tablet/types";
import { Card, ErrorState, Field, ImageField, NoAccess, Skeleton, attempt, btn, input, useLoad } from "../staff/kit";
import { Page } from "./AdminShell";

const MAX_TEXT = 600;
const HEX = /^#[0-9a-fA-F]{6}$/;
export const SWATCHES = [DEFAULT_ACCENT, "#1F5C3F", "#C2552B", "#13294B", "#7A2E5C", "#E9963F"];

type Texts = { sq: string; en: string };
type TextKey = "intro" | "about" | "hours";

export interface Draft {
  display_name: string;
  tagline: string;
  address: string;
  logo_url: string;
  cover_url: string;
  accent: string;
  font: string;
  instagram: string;
  intro: Texts;
  about: Texts;
  hours: Texts;
}

const STRING_KEYS = ["display_name", "tagline", "address", "logo_url", "cover_url", "accent", "font", "instagram"] as const;
const TEXT_KEYS: TextKey[] = ["intro", "about", "hours"];

const texts = (v: Branding["intro"]): Texts => ({ sq: v?.sq ?? "", en: v?.en ?? "" });

export function fromRestaurant(r: GuestRestaurant): Draft {
  const b = r.branding as Branding & { display_name?: string };
  return {
    display_name: b.display_name || r.name,
    tagline: b.tagline ?? "",
    address: b.address ?? "",
    logo_url: b.logo_url ?? "",
    cover_url: b.cover_url ?? "",
    accent: (b.accent && HEX.test(b.accent) ? b.accent : DEFAULT_ACCENT).toUpperCase(),
    font: fontOf(b.font).key,
    instagram: b.instagram ?? "",
    intro: texts(b.intro),
    about: texts(b.about),
    hours: texts(b.hours),
  };
}

/** Only the fields that differ from what is published (texts go as a {sq, en} pair). */
function changedFields(saved: Draft, draft: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of STRING_KEYS) if (draft[k] !== saved[k]) out[k] = draft[k];
  for (const k of TEXT_KEYS) if (draft[k].sq !== saved[k].sq || draft[k].en !== saved[k].en) out[k] = { ...draft[k] };
  return out;
}

export default function BrandingPage() {
  const slug = useSlug();
  const restaurant = useLoad<GuestRestaurant>(`/guest/${slug}/restaurant`);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lang, setLang] = useState<Lang>("sq");
  const [textLang, setTextLang] = useState<Lang>("sq");
  const [busy, setBusy] = useState(false);

  const changes = useMemo(() => (saved && draft ? changedFields(saved, draft) : {}), [saved, draft]);
  const dirty = Object.keys(changes).length > 0;

  // Published values arrive (first load, after publishing, live reload): keep unsaved edits
  useEffect(() => {
    if (!restaurant.data) return;
    const next = fromRestaurant(restaurant.data);
    setSaved(next);
    setDraft((d) => (d && saved && Object.keys(changedFields(saved, d)).length ? d : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurant.data]);

  // Leaving the page (closing the tab, reloading) with unpublished changes
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  // Same rule as the server: button text (ink or white) must reach WCAG AA 4.5:1
  const accentValid = !!draft && HEX.test(draft.accent) && buttonContrast(draft.accent) >= AA;

  const publish = async () => {
    if (!draft || !dirty || !accentValid) return;
    setBusy(true);
    const body = changes;
    const ok = await attempt(() => api.put("/restaurant/branding", body), "U publikua – tabletët përditësohen menjëherë");
    setBusy(false);
    if (ok) {
      setSaved(draft);
      void restaurant.reload();
    }
  };

  const actions = draft && (
    <>
      <button onClick={() => saved && setDraft(saved)} disabled={!dirty || busy} className={`${btn.outline} h-11`}>
        Anulo ndryshimet
      </button>
      <button onClick={publish} disabled={!dirty || busy || !accentValid} className={`${btn.dark} h-11`}>
        {busy ? "Po publikohet…" : "Publiko ndryshimet"}
      </button>
    </>
  );

  let body: ReactNode;
  if (restaurant.forbidden) body = <NoAccess what="ndryshimin e pamjes së markës" />;
  else if (!draft) body = restaurant.error ? <ErrorState text={restaurant.error} onRetry={() => void restaurant.reload()} /> : <Skeleton rows={5} />;
  else {
    body = (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Card title="Emri & përshkrimi">
            <div className="flex flex-col gap-3">
              <Field label="Emri që shohin mysafirët">
                <input value={draft.display_name} maxLength={160} onChange={(e) => set("display_name", e.target.value)} className={input} />
              </Field>
              <Field label="Slogani" hint="Shfaqet në ekranin e mirëseardhjes kur s'ka tekst hyrës.">
                <input value={draft.tagline} maxLength={120} onChange={(e) => set("tagline", e.target.value)} className={input} placeholder="p.sh. Peshk i freskët çdo ditë" />
              </Field>
              <Field label="Adresa">
                <input value={draft.address} maxLength={200} onChange={(e) => set("address", e.target.value)} className={input} />
              </Field>
              <Field label="Instagram">
                <input value={draft.instagram} maxLength={80} onChange={(e) => set("instagram", e.target.value)} className={input} placeholder="@restoranti" />
              </Field>
            </div>
          </Card>

          <Card title="Logo & kopertina">
            <div className="flex flex-col gap-4">
              <ImageField
                label="Logo"
                kind="logo"
                value={draft.logo_url}
                onChange={(v) => set("logo_url", v)}
                previewClass="h-16 w-16"
                hint="Katror, mirë me sfond transparent (PNG). E zvogëlojmë në 512 px."
              />
              <ImageField
                label="Foto e kopertinës"
                kind="cover"
                value={draft.cover_url}
                onChange={(v) => set("cover_url", v)}
                previewClass="h-16 w-28"
                hint="Horizontale, p.sh. salla ose pjata kryesore. E optimizojmë për tabletë (deri 2000 px)."
              />
            </div>
          </Card>

          <Card title="Shkronjat e titujve">
            <FontPicker value={draft.font} sample={draft.display_name} onChange={(v) => set("font", v)} />
          </Card>

          <Card title="Ngjyra kryesore">
            <AccentPicker value={draft.accent} onChange={(v) => set("accent", v)} />
          </Card>

          <Card
            title="Tekstet"
            aside={
              <div className="flex gap-1 rounded-xl bg-guest-chip p-1" role="group" aria-label="Gjuha e teksteve">
                {(["sq", "en"] as const).map((l) => (
                  <button
                    key={l}
                    onClick={() => setTextLang(l)}
                    aria-pressed={textLang === l}
                    className={`h-8 w-11 rounded-lg text-sm font-bold ${textLang === l ? "bg-guest-ink text-white" : ""}`}
                  >
                    {l.toUpperCase()}
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex flex-col gap-3">
              {(
                [
                  ["intro", "Teksti hyrës", "Shfaqet nën emrin në ekranin e mirëseardhjes."],
                  ["about", "Rreth nesh", "Në faqen “Rreth restorantit” të tabletit."],
                  ["hours", "Orari", "p.sh. Çdo ditë 12:00–23:00"],
                ] as const
              ).map(([k, label, hint]) => (
                <TextBox
                  key={k}
                  label={`${label} (${textLang.toUpperCase()})`}
                  hint={hint}
                  value={draft[k][textLang]}
                  onChange={(v) => set(k, { ...draft[k], [textLang]: v })}
                />
              ))}
            </div>
          </Card>
        </div>

        <div className="flex flex-col gap-2 xl:sticky xl:top-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-bold uppercase tracking-[0.12em] text-guest-muted">Parapamje live · tableti në tavolinë</span>
            <div className="flex gap-1 rounded-xl bg-white p-1" role="group" aria-label="Gjuha e parapamjes">
              {(["sq", "en"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  aria-pressed={lang === l}
                  className={`h-8 w-11 rounded-lg text-sm font-bold ${lang === l ? "bg-guest-ink text-white" : ""}`}
                >
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <TabletPreview draft={draft} lang={lang} onLang={setLang} />
          <span className="text-sm text-guest-muted">
            {window.location.host}/<b className="text-guest-ink">{slug}</b>/t/7
          </span>
          {dirty && <span className="text-sm font-semibold text-[#9A5B00]">Ndryshime të papublikuara – mysafirët shohin ende pamjen e vjetër.</span>}
        </div>
      </div>
    );
  }

  return (
    <Page title="Pamja e markës" sub="Logo, kopertina, ngjyra dhe tekstet që shohin mysafirët tuaj" actions={actions}>
      {body}
    </Page>
  );
}

/* ------------------------------------------------------------------ form parts */

function TextBox({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between text-sm font-semibold">
        {label}
        <span className={`text-xs font-normal ${value.length >= MAX_TEXT ? "text-status-alert" : "text-guest-muted"}`}>
          {value.length}/{MAX_TEXT}
        </span>
      </span>
      <textarea
        value={value}
        maxLength={MAX_TEXT}
        rows={3}
        onChange={(e) => onChange(e.target.value.slice(0, MAX_TEXT))}
        className="w-full resize-y rounded-xl border border-guest-line bg-white px-3 py-2.5 text-[15px] outline-none focus:border-guest-ink"
      />
      <span className="text-xs text-guest-muted">{hint}</span>
    </label>
  );
}

export function FontPicker({ value, sample, onChange }: { value: string; sample: string; onChange: (v: string) => void }) {
  useEffect(() => FONTS.forEach((f) => loadFont(f.key)), []);
  return (
    <div role="radiogroup" aria-label="Shkronjat e titujve" className="grid grid-cols-2 gap-2">
      {FONTS.map((f) => {
        const on = value === f.key;
        return (
          <button
            key={f.key}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(f.key)}
            className={`flex flex-col items-start gap-0.5 rounded-xl border-2 px-3 py-2.5 text-left ${on ? "border-guest-ink bg-[#F1FBD4]" : "border-guest-line bg-white"}`}
          >
            <span style={{ fontFamily: f.family }} className="w-full truncate text-xl font-bold leading-tight">
              {sample || "Aa Bb Ëë Çç"}
            </span>
            <span className="text-xs font-semibold text-guest-muted">{f.name}</span>
          </button>
        );
      })}
      <p className="col-span-2 text-xs text-guest-muted">Vlen për titujt te mysafirët; teksti i zakonshëm mbetet i lexueshëm me shkronjat e platformës.</p>
    </div>
  );
}

export function AccentPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const valid = HEX.test(value);
  const ink = valid ? textOn(value) : "#16181A";
  const ratio = valid ? contrast(value, ink) : 0;
  const shades = valid && ratio < AA ? passingShades(value) : [];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Ngjyrat e gatshme">
        {SWATCHES.map((c) => {
          const on = valid && value.toUpperCase() === c.toUpperCase();
          return (
            <button
              key={c}
              onClick={() => onChange(c)}
              aria-label={`Ngjyra ${c}`}
              aria-pressed={on}
              style={{ background: c }}
              className={`h-12 w-12 rounded-xl ${on ? "ring-2 ring-guest-ink ring-offset-2" : ""}`}
            />
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <input
          value={value}
          onChange={(e) => {
            const v = e.target.value.trim();
            onChange((v.startsWith("#") ? v : `#${v}`).toUpperCase().slice(0, 7));
          }}
          aria-label="Ngjyra (hex)"
          className={`${input} w-32 font-mono ${valid ? "" : "!border-status-alert"}`}
        />
        <input
          type="color"
          value={valid ? value.toLowerCase() : "#c8f135"}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          aria-label="Zgjidh ngjyrën"
          className="h-11 w-14 cursor-pointer rounded-xl border border-guest-line bg-white p-1"
        />
        <span
          className="flex h-11 flex-1 items-center justify-center rounded-xl text-sm font-bold"
          style={{ background: valid ? value : "#EFF0EE", color: ink }}
        >
          Shembull butoni
        </span>
      </div>
      {!valid ? (
        <span role="alert" className="text-sm text-status-alert">
          Ngjyra duhet të jetë si #1A2B3C.
        </span>
      ) : ratio < AA ? (
        <div role="alert" className="flex flex-col gap-2 rounded-xl bg-[#FDECEA] px-3 py-2.5 text-sm text-[#B42318]">
          <span>
            <b>Nuk publikohet:</b> teksti mbi këtë ngjyrë arrin vetëm {ratio.toFixed(2)}:1 – WCAG AA kërkon 4,5:1, që butonat të lexohen nga të gjithë.
          </span>
          <span className="flex flex-wrap items-center gap-2">
            Provoni:
            {shades.map((c) => (
              <button key={c} onClick={() => onChange(c)} className="flex h-9 items-center gap-2 rounded-lg border border-[#F3C2BD] bg-white px-2.5 font-mono text-guest-ink">
                <span className="h-5 w-5 rounded" style={{ background: c }} />
                {c}
              </button>
            ))}
          </span>
        </div>
      ) : (
        <span className="text-sm text-guest-muted">
          <b className="text-[#17703F]">✓ WCAG AA</b> · kontrasti i tekstit {ratio.toFixed(1).replace(".", ",")}:1 ({ink === "#FFFFFF" ? "tekst i bardhë" : "tekst i errët"}, zgjidhet vetë).{" "}
          {value.toUpperCase() === DEFAULT_ACCENT ? "Tema standarde e Tablio-s." : ""}
        </span>
      )}
    </div>
  );
}

/** The logo in a rounded tile, or the name's initials. */
function Mark({ name, logo, size }: { name: string; logo: string; size: number }) {
  const radius = Math.round(size * 0.28);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [logo]);
  if (logo && !broken)
    return (
      <img
        src={logo}
        alt=""
        onError={() => setBroken(true)}
        style={{ width: size, height: size, borderRadius: radius }}
        className="flex-none bg-white object-contain"
      />
    );
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: radius, fontSize: Math.round(size * 0.36) }}
      className="flex flex-none items-center justify-center bg-guest-ink font-display font-extrabold tracking-tight text-white"
    >
      {initials(name)}
    </span>
  );
}

/* ------------------------------------------------------------------ live preview */

const W = 1024;
const H = 640;

/** The tablet's welcome screen (AttractScreen) drawn from the draft, scaled down to fit. */
export function TabletPreview({ draft, lang, onLang }: { draft: Draft; lang: Lang; onLang: (l: Lang) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.55);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => el.clientWidth && setScale(el.clientWidth / W);
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const t = STRINGS[lang];
  const accent = HEX.test(draft.accent) ? draft.accent : DEFAULT_ACCENT;
  const intro = localized(draft.intro, lang) || draft.tagline;

  return (
    <div className="rounded-[28px] bg-guest-ink p-3 shadow-xl" data-testid="branding-preview">
      <div ref={box} className="relative w-full overflow-hidden rounded-[18px]" style={{ aspectRatio: `${W} / ${H}` }}>
        <div
          className="absolute left-0 top-0 flex origin-top-left bg-guest-bg text-guest-ink"
          style={{ width: W, height: H, transform: `scale(${scale})`, ...themeVars({ accent, font: draft.font }) }}
          aria-label="Parapamja e tabletit"
        >
          {/* Photo side */}
          <div className="relative h-full w-[47.5%] flex-none overflow-hidden bg-[#ECE7DF]">
            <div className="photo-stripes absolute inset-0" />
            {draft.cover_url && <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("${draft.cover_url.replace(/"/g, "%22")}")` }} />}
          </div>
          {/* Text side */}
          <div className="flex min-w-0 flex-1 flex-col gap-6 px-11 py-8">
            <div className="flex justify-end">
              <div className="flex gap-1 rounded-2xl bg-guest-chip p-1">
                {(["sq", "en"] as const).map((l) => (
                  <button
                    key={l}
                    tabIndex={-1}
                    onClick={() => onLang(l)}
                    className={`h-12 w-[52px] rounded-xl text-[17px] font-bold ${lang === l ? "bg-guest-ink text-white" : ""}`}
                  >
                    {l.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col justify-center gap-6">
              <Mark name={draft.display_name} logo={draft.logo_url} size={88} />
              <div className="flex flex-col gap-3">
                <span className="text-base font-bold uppercase tracking-[0.12em] text-guest-muted">{t.welcomeTo}</span>
                <h1 data-testid="preview-name" className="line-clamp-2 break-words font-display text-[52px] font-bold leading-[1.04] tracking-tight">
                  {draft.display_name}
                </h1>
                {intro && <p className="line-clamp-4 max-w-[520px] text-xl leading-normal text-guest-muted">{intro}</p>}
              </div>
              <span className="flex items-baseline gap-4 self-start rounded-2xl border border-guest-line bg-white px-6 py-3.5">
                <span className="text-xl text-guest-muted">{t.table}</span>
                <span className="font-display text-[44px] font-bold leading-none">7</span>
              </span>
              <span className="flex h-[72px] max-w-[400px] items-center justify-center gap-2.5 rounded-2xl bg-guest-accent px-8 text-[22px] font-bold text-guest-accent-ink">
                {t.seeMenu} →
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="flex h-[58px] items-center rounded-2xl border border-guest-line bg-white px-6 text-lg font-bold">{t.waiter}</span>
              <span className="text-base text-guest-muted">
                {t.poweredBy} <strong className="font-bold text-guest-ink">tablio</strong>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
