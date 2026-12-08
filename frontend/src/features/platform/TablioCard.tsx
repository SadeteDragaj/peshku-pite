/* Shell for Tablio's own (non-restaurant) screens: device pairing. */

import type { ReactNode } from "react";

export function TablioCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-tablio-bg p-6 text-tablio-ink">
      <div className="flex w-full max-w-[440px] flex-col gap-5 rounded-[24px] bg-tablio-card p-8 shadow-soft md:p-10">
        <span className="font-serif text-lg font-medium italic tracking-[-0.02em]">tablio</span>
        <div className="flex flex-col gap-1.5">
          <h1 className="font-serif text-3xl font-medium tracking-[-0.015em]">{title}</h1>
          {subtitle && <p className="text-base text-tablio-muted">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

export const tablioInput =
  "h-12 rounded-xl border border-tablio-line bg-tablio-card px-4 text-base outline-none focus:border-tablio-ink";
export const tablioButton =
  "h-14 rounded-full bg-tablio-olive text-lg font-semibold text-tablio-olive-ink transition-[filter] hover:brightness-110 disabled:opacity-50";

export function TablioError({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-xl bg-tablio-error-tint px-4 py-3 text-sm font-semibold text-tablio-error">
      {text}
    </p>
  );
}
