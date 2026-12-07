/* Onboarding: the 7 steps and the frame both halves of the wizard share (sign-up page = steps 1–2,
 * /:slug/onboarding = steps 3–7). Albanian, like every staff screen. */

import type { ReactNode } from "react";

export const STEPS = ["Llogaria", "Restoranti", "Pamja", "Menyja", "Tavolinat", "Kodet QR", "Live"] as const;

export function Stepper({ step }: { step: number }) {
  return (
    <ol aria-label="Hapat e konfigurimit" className="flex flex-wrap gap-x-1 gap-y-2">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const state = n < step ? "done" : n === step ? "current" : "todo";
        return (
          <li
            key={label}
            aria-current={state === "current" ? "step" : undefined}
            className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-semibold ${
              state === "current" ? "bg-guest-ink text-white" : state === "done" ? "text-guest-ink" : "text-guest-muted"
            }`}
          >
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                state === "todo" ? "bg-guest-chip" : "bg-[#C8F135] text-guest-ink"
              }`}
            >
              {state === "done" ? "✓" : n}
            </span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/** Page frame: Tablio mark, the stepper, a title and the step's content. */
export function WizardFrame({ step, title, sub, children }: { step: number; title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-guest-bg text-guest-ink">
      <header className="flex h-16 items-center gap-3 border-b border-guest-line bg-white px-4 md:px-8">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-guest-ink" aria-hidden="true">
          <span className="h-3.5 w-3.5 rounded-full bg-[#C8F135]" />
        </span>
        <span className="font-display text-xl font-bold">tablio</span>
        <span className="flex-1" />
        <span className="text-sm font-semibold text-guest-muted">
          Hapi {step}/{STEPS.length}
        </span>
      </header>
      <main className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-4 py-6 md:py-10">
        <Stepper step={step} />
        <div>
          <h1 className="font-display text-3xl font-bold md:text-4xl">{title}</h1>
          {sub && <p className="mt-2 text-[17px] text-guest-muted">{sub}</p>}
        </div>
        {children}
      </main>
    </div>
  );
}

/** Albanian text for the slug check's reasons. */
export const SLUG_REASON: Record<string, string> = {
  invalid: "Përdorni 3–50 shkronja të vogla, shifra dhe viza (-), pa hapësira.",
  reserved: "Kjo adresë është e rezervuar nga Tablio.",
  taken: "Kjo adresë është e zënë.",
};

/** "Furra e Lagjes – Tiranë" → "furra-e-lagjes-tirane" (same rule as the server). */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}
