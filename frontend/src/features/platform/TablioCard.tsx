/* Shell for Tablio's own (non-restaurant) screens: pairing, invites, platform admin. */

import type { ReactNode } from "react";

export function TablioCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-tablio-bg p-6 text-tablio-ink">
      <div className="flex w-full max-w-[440px] flex-col gap-5 rounded-[24px] border border-tablio-line bg-tablio-card p-8 md:p-10">
        <span className="font-display text-lg font-extrabold tracking-tight">tablio</span>
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{title}</h1>
          {subtitle && <p className="text-base text-tablio-muted">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

export const tablioInput =
  "h-12 rounded-xl border border-tablio-line bg-white px-4 text-base outline-none focus:border-tablio-ink";
export const tablioButton =
  "h-14 rounded-2xl bg-tablio-lime text-lg font-extrabold text-tablio-ink disabled:opacity-50";

export function TablioError({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-xl bg-tablio-error-tint px-4 py-3 text-sm font-semibold text-tablio-error">
      {text}
    </p>
  );
}
