/* /signup – onboarding steps 1–2: the owner's account, then the restaurant and its address
 * (slug), checked live. Submitting both creates the restaurant on a free trial, signs the
 * owner in and continues the wizard at /:slug/onboarding (step 3). */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, api, request, storeSignup } from "../../lib/api";
import { Card, Field, btn, input } from "../staff/kit";
import { SLUG_REASON, WizardFrame, slugify } from "./shared";

interface SlugCheck {
  slug: string;
  available: boolean;
  reason: "" | "invalid" | "reserved" | "taken";
  suggestion: string;
}

const CURRENCIES = ["EUR", "ALL", "USD", "GBP", "CHF"];

export default function SignupPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2>(1);
  const [account, setAccount] = useState({ full_name: "", email: "", password: "" });
  const [place, setPlace] = useState({ restaurant_name: new URLSearchParams(window.location.search).get("name")?.slice(0, 80) ?? "", slug: "", address: "", currency: "EUR", default_language: "sq" });
  const [slugEdited, setSlugEdited] = useState(false);
  const [check, setCheck] = useState<SlugCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Hapni restorantin tuaj · Tablio";
  }, []);

  // The address follows the name until the owner edits it
  useEffect(() => {
    if (!slugEdited) setPlace((p) => ({ ...p, slug: slugify(p.restaurant_name) }));
  }, [place.restaurant_name, slugEdited]);

  // Live check, a moment after typing stops
  const seq = useRef(0);
  useEffect(() => {
    const slug = place.slug;
    if (!slug) return setCheck(null);
    const n = ++seq.current;
    const t = window.setTimeout(() => {
      api.get<SlugCheck>(`/onboarding/slug?slug=${encodeURIComponent(slug)}`).then(
        (c) => n === seq.current && setCheck(c),
        () => n === seq.current && setCheck(null),
      );
    }, 350);
    return () => window.clearTimeout(t);
  }, [place.slug]);

  const toStep2 = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStep(2);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = await request<{ access_token: string; refresh_token: string; restaurant_slug: string }>(
        "/onboarding/signup",
        { method: "POST", body: JSON.stringify({ ...account, email: account.email.trim(), ...place }) },
        false,
      );
      storeSignup(body);
      navigate(`/${body.restaurant_slug}/onboarding`, { replace: true });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.detail === "email_registered") {
        setStep(1);
        setError("Ky email ka tashmë një llogari në Tablio. Shkruani fjalëkalimin e saj për t'i shtuar restorantin e ri, ose hyni.");
      } else if (err instanceof ApiError && String(err.detail).startsWith("slug_")) {
        const suggestion = String(err.data?.suggestion ?? "");
        setError(`${SLUG_REASON[err.detail.slice(5)] ?? "Adresa nuk mund të përdoret."} Provoni: ${suggestion}`);
        if (suggestion) {
          setSlugEdited(true);
          setPlace((p) => ({ ...p, slug: suggestion }));
        }
      } else if (err instanceof ApiError && err.status === 429) {
        setError("Shumë regjistrime nga kjo lidhje. Provoni sërish pas pak.");
      } else if (err instanceof ApiError && err.status === 422) {
        setError("Kontrolloni fushat: emri, emaili dhe fjalëkalimi (të paktën 8 shenja).");
      } else {
        setError("Nuk u lidh me serverin. Provoni sërish.");
      }
    }
  };

  const host = typeof window !== "undefined" ? window.location.host : "tablio.app";
  const slugOk = !!check && check.slug === place.slug && check.available;

  return (
    <WizardFrame
      step={step}
      title={step === 1 ? "Hapni restorantin tuaj në Tablio" : "Restoranti juaj"}
      sub={step === 1 ? "Krijoni llogarinë e pronarit. Prova është falas, pa kartë." : "Emri dhe adresa ku mysafirët hapin menynë."}
    >
      {error && (
        <p role="alert" className="rounded-2xl bg-[#FDECEA] px-4 py-3 text-[15px] font-semibold text-status-alert">
          {error}
        </p>
      )}

      {step === 1 ? (
        <Card>
          <form onSubmit={toStep2} className="flex flex-col gap-4">
            <Field label="Emri juaj">
              <input
                className={input}
                required
                minLength={2}
                autoComplete="name"
                value={account.full_name}
                onChange={(e) => setAccount({ ...account, full_name: e.target.value })}
              />
            </Field>
            <Field label="Email">
              <input
                className={input}
                type="email"
                required
                autoComplete="email"
                value={account.email}
                onChange={(e) => setAccount({ ...account, email: e.target.value })}
              />
            </Field>
            <Field label="Fjalëkalimi" hint="Të paktën 8 shenja.">
              <input
                className={input}
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={account.password}
                onChange={(e) => setAccount({ ...account, password: e.target.value })}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button type="submit" className={`${btn.primary} h-12 px-6`}>
                Vazhdo
              </button>
              <Link to="/login" className="text-sm font-semibold text-guest-muted underline">
                Keni llogari? Hyni
              </Link>
            </div>
          </form>
        </Card>
      ) : (
        <Card>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field label="Emri i restorantit">
              <input
                className={input}
                required
                minLength={2}
                maxLength={160}
                value={place.restaurant_name}
                onChange={(e) => setPlace({ ...place, restaurant_name: e.target.value })}
              />
            </Field>
            <Field label="Adresa në Tablio" hint={`${host}/${place.slug || "emri-juaj"}/t/1 · kjo shkon në kodet QR`}>
              <div className="flex items-center gap-2">
                <span className="hidden text-[15px] text-guest-muted sm:inline">{host}/</span>
                <input
                  className={`${input} font-mono`}
                  required
                  aria-describedby="slug-status"
                  value={place.slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setPlace({ ...place, slug: e.target.value.toLowerCase().replace(/\s+/g, "-") });
                  }}
                />
              </div>
            </Field>
            <p id="slug-status" aria-live="polite" className="-mt-2 min-h-5 text-sm font-semibold">
              {check && check.slug === place.slug && (
                check.available ? (
                  <span className="text-[#17703F]">✓ E lirë</span>
                ) : (
                  <span className="text-status-alert">
                    {SLUG_REASON[check.reason]}{" "}
                    {check.suggestion && (
                      <button
                        type="button"
                        className="underline"
                        onClick={() => {
                          setSlugEdited(true);
                          setPlace({ ...place, slug: check.suggestion });
                        }}
                      >
                        Përdor {check.suggestion}
                      </button>
                    )}
                  </span>
                )
              )}
            </p>
            <Field label="Adresa e lokalit (opsionale)">
              <input className={input} maxLength={200} value={place.address} onChange={(e) => setPlace({ ...place, address: e.target.value })} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Monedha">
                <select className={input} value={place.currency} onChange={(e) => setPlace({ ...place, currency: e.target.value })}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Gjuha e parë e menysë">
                <select className={input} value={place.default_language} onChange={(e) => setPlace({ ...place, default_language: e.target.value })}>
                  <option value="sq">Shqip</option>
                  <option value="en">English</option>
                </select>
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button type="button" className={`${btn.outline} h-12`} onClick={() => setStep(1)}>
                Prapa
              </button>
              <button type="submit" disabled={busy || !slugOk} className={`${btn.primary} h-12 px-6`}>
                {busy ? "Po krijohet…" : "Krijo restorantin"}
              </button>
            </div>
          </form>
        </Card>
      )}
    </WizardFrame>
  );
}
