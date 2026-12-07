/* Bëje tëndin (demo only): try another name, colour and heading font on the demo's tablet –
 * nothing is saved – then start your own restaurant. Shown only in the demo restaurant. */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useSlug } from "../../lib/tenant";
import { initials } from "../tablet/theme";
import { fontOf } from "../tablet/fonts";
import type { GuestRestaurant, Lang } from "../tablet/types";
import { ErrorState, Skeleton, btn, useLoad, useMe } from "../staff/kit";
import { Page } from "./AdminShell";
import { FontPicker, SWATCHES, TabletPreview, fromRestaurant, type Draft } from "./BrandingPage";

export const EXAMPLES: { name: string; accent: string; font: string }[] = [
  { name: "Restoranti Juaj", accent: "#1F5C3F", font: "fraunces" },
  { name: "Kafe e Qytetit", accent: "#C2552B", font: "dm-serif-display" },
  { name: "Furra e Lagjes", accent: "#13294B", font: "outfit" },
];

export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/ë/g, "e")
    .replace(/ç/g, "c")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export default function MakeItYoursPage() {
  const slug = useSlug();
  const me = useMe();
  const restaurant = useLoad<GuestRestaurant>(`/guest/${slug}/restaurant`);
  const [demo, setDemo] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lang, setLang] = useState<Lang>("sq");

  useEffect(() => {
    if (!restaurant.data) return;
    const d = fromRestaurant(restaurant.data);
    setDemo(d);
    setDraft({ ...d, display_name: EXAMPLES[0].name, accent: EXAMPLES[0].accent, font: EXAMPLES[0].font, logo_url: "" });
  }, [restaurant.data]);

  if (me && !me.restaurant.is_demo) return <ErrorState text="Kjo faqe është vetëm në demo." />;
  if (restaurant.error) return <ErrorState text={restaurant.error} onRetry={restaurant.reload} />;
  if (!draft || !demo) return <Skeleton rows={5} />;

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  return (
    <Page title="Bëje tëndin" badge={<span className="rounded-full bg-[#C8F135] px-2 py-0.5 text-[11px] font-bold">demo</span>}>
      <div className="grid gap-8 xl:grid-cols-[380px_1fr]">
        <div className="flex flex-col gap-5">
          <div>
            <span className="rounded-lg bg-[#C8F135] px-2.5 py-1 text-xs font-extrabold tracking-wider">BËJE TËNDIN</span>
            <h2 className="mt-3 font-display text-4xl font-bold leading-tight">E njëjta meny, me markën e restorantit tuaj.</h2>
            <p className="mt-2 text-guest-muted">Logoja, ngjyra dhe shkronjat tuaja. Mysafiri sheh restorantin tuaj, jo ne.</p>
          </div>

          <section aria-label="Shembuj" className="flex flex-col gap-2">
            <h3 className="font-bold">Shembuj</h3>
            {EXAMPLES.map((ex) => {
              const on = draft.display_name === ex.name;
              return (
                <button
                  key={ex.name}
                  aria-pressed={on}
                  onClick={() => set({ display_name: ex.name, accent: ex.accent, font: ex.font })}
                  className={`flex items-center gap-3 rounded-2xl border-2 p-3 text-left ${on ? "border-guest-ink bg-white" : "border-guest-line bg-guest-bg"}`}
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: ex.accent }}>
                    {initials(ex.name)}
                  </span>
                  <span className="text-lg font-bold" style={{ fontFamily: fontOf(ex.font).family }}>
                    {ex.name}
                  </span>
                </button>
              );
            })}
            <label className="mt-1 flex flex-col gap-1 text-sm font-semibold">
              Emri i restorantit tuaj
              <input
                value={draft.display_name}
                maxLength={60}
                onChange={(e) => set({ display_name: e.target.value })}
                className="h-11 rounded-xl border border-guest-line bg-white px-3 font-normal"
              />
            </label>
          </section>

          <section aria-label="Ngjyra" className="flex flex-col gap-2">
            <h3 className="font-bold">Ngjyra</h3>
            <div className="flex flex-wrap gap-2">
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  aria-label={`Ngjyra ${c}`}
                  aria-pressed={draft.accent.toUpperCase() === c.toUpperCase()}
                  onClick={() => set({ accent: c })}
                  className={`h-12 w-12 rounded-xl ${draft.accent.toUpperCase() === c.toUpperCase() ? "ring-2 ring-guest-ink ring-offset-2" : ""}`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </section>

          <section aria-label="Shkronjat" className="flex flex-col gap-2">
            <h3 className="font-bold">Shkronjat</h3>
            <FontPicker value={draft.font} sample={draft.display_name} onChange={(font) => set({ font })} />
          </section>

          <button onClick={() => setDraft({ ...demo })} className={`${btn.outline} h-12`}>
            Kthe temën e demos
          </button>
          <Link to={`/signup?name=${encodeURIComponent(draft.display_name)}`} className={`${btn.primary} h-12`}>
            Krijo restorantin tënd
          </Link>
          <p className="text-sm text-guest-muted">Asgjë nuk ruhet këtu. Në restorantin tuaj ndryshimet bëhen te Pamja e markës dhe shfaqen menjëherë në çdo tablet dhe telefon.</p>
        </div>

        <div className="flex flex-col items-center gap-3">
          <TabletPreview draft={draft} lang={lang} onLang={setLang} />
          <span className="text-sm text-guest-muted">
            {window.location.host}/<b className="text-guest-ink">{slugOf(draft.display_name) || "restoranti-juaj"}</b>/t/7 · e njëjta meny, çmime dhe rrjedhë si në demo
          </span>
        </div>
      </div>
    </Page>
  );
}
