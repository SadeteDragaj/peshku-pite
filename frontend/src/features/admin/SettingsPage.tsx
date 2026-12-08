/* Settings: the look is read-only (Tablio sets name, logo, colours and font in the database);
 * opening hours and ticket timers are the restaurant's own. Languages follow the plan's switches. */

import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { useTenant } from "../../lib/tenantConfig";
import { Avatar, Card, ErrorState, Field, Skeleton, attempt, btn, input, useLoad } from "../staff/kit";
import { Page } from "./AdminShell";

interface Settings {
  kitchen_warn_min: number;
  kitchen_late_min: number;
  ticket_target_min: number;
  guest: { hours: { sq?: string; en?: string } };
}

const LANG: Record<string, string> = { sq: "Shqip", en: "English" };

export default function SettingsPage() {
  const tenant = useTenant();
  const state = useLoad<Settings>("/restaurant/settings");
  const [form, setForm] = useState({ warn: 8, late: 15, target: 15, hoursSq: "", hoursEn: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const s = state.data;
    if (s)
      setForm({
        warn: s.kitchen_warn_min,
        late: s.kitchen_late_min,
        target: s.ticket_target_min,
        hoursSq: s.guest.hours.sq ?? "",
        hoursEn: s.guest.hours.en ?? "",
      });
  }, [state.data]);

  const problem = useMemo(() => {
    if (!(form.warn >= 1 && form.late >= 2 && form.target >= 1)) return "Kohët janë minuta, të paktën 1.";
    if (form.late <= form.warn) return "Koha “vonë” duhet të jetë më e madhe se “kujdes”.";
    return null;
  }, [form]);

  const save = async () => {
    setSaving(true);
    const ok = await attempt(
      () =>
        api.put("/restaurant/settings", {
          kitchen_warn_min: form.warn,
          kitchen_late_min: form.late,
          ticket_target_min: form.target,
          hours: { sq: form.hoursSq.trim(), en: form.hoursEn.trim() },
        }),
      "Cilësimet u ruajtën",
    );
    setSaving(false);
    if (ok) {
      void state.reload();
      void tenant.reload();
    }
  };

  const config = tenant.config;
  const languages = [config?.default_language ?? "sq", ...(tenant.features.english_menu && config?.default_language !== "en" ? ["en"] : [])];
  const num = (k: "warn" | "late" | "target", label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <input type="number" min={1} max={240} value={form[k]} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) || 0 })} className={input} />
    </Field>
  );

  return (
    <Page title="Cilësimet" sub="Orari, gjuhët dhe kohët e kuzhinës.">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card title="Pamja">
          <div className="flex items-center gap-4" data-testid="brand-readonly">
            {config?.logo_url ? (
              <img src={config.logo_url} alt={`Logo e ${config.name}`} className="h-16 w-16 flex-none rounded-2xl bg-guest-bg object-contain p-1" />
            ) : (
              <Avatar name={config?.name ?? "?"} size={64} dark />
            )}
            <div className="min-w-0">
              <p className="label-caps text-guest-faint">Emri</p>
              <p className="truncate font-serif text-2xl font-medium tracking-[-0.02em]">{config?.name}</p>
            </div>
          </div>
          <p className="mt-4 rounded-lg bg-guest-bg px-3 py-2.5 text-sm text-guest-muted">Për ndryshime të pamjes, kontaktoni Tablio.</p>
        </Card>

        <Card title="Gjuhët">
          <ul className="flex flex-wrap gap-2" aria-label="Gjuhët e menysë">
            {languages.map((l, i) => (
              <li key={l} className="flex items-center gap-2 rounded-full bg-guest-chip px-3 py-1.5 text-sm font-semibold">
                {LANG[l] ?? l.toUpperCase()}
                {i === 0 && <span className="text-xs font-medium text-guest-muted">kryesore</span>}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-guest-muted">Mysafirët zgjedhin gjuhën në tabletë. Për gjuhë të tjera, kontaktoni Tablio.</p>
        </Card>
      </div>

      {state.error ? (
        <ErrorState text={state.error} onRetry={() => void state.reload()} />
      ) : !state.data ? (
        <Skeleton rows={4} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Orari i punës">
            <div className="flex flex-col gap-3">
              <Field label="Shqip" hint="Shfaqet te “Rreth nesh” në tabletë">
                <textarea rows={2} value={form.hoursSq} onChange={(e) => setForm({ ...form, hoursSq: e.target.value })} placeholder="Çdo ditë 08:00 – 00:00" className={`${input} h-auto py-2`} maxLength={600} />
              </Field>
              <Field label="English">
                <textarea rows={2} value={form.hoursEn} onChange={(e) => setForm({ ...form, hoursEn: e.target.value })} placeholder="Every day 8 am – midnight" className={`${input} h-auto py-2`} maxLength={600} />
              </Field>
            </div>
          </Card>
          <Card title="Kohët e biletave">
            <div className="grid grid-cols-3 gap-3">
              {num("warn", "Kujdes (min)", "Bileta bëhet portokalli")}
              {num("late", "Vonë (min)", "Bileta bëhet e kuqe")}
              {num("target", "Objektivi (min)", "Paneli live")}
            </div>
            {problem && <p className="mt-3 rounded-lg bg-guest-warn-tint px-3 py-2 text-sm font-semibold text-guest-warn">{problem}</p>}
          </Card>
        </div>
      )}

      <div className="flex justify-end">
        <button className={`${btn.primary} h-12 px-8`} disabled={!state.data || !!problem || saving} onClick={() => void save()}>
          {saving ? "Duke ruajtur…" : "Ruaj ndryshimet"}
        </button>
      </div>
    </Page>
  );
}
