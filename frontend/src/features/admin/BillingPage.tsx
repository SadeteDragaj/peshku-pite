/* Abonimi: the restaurant's plan and subscription status. Read-only for now – plan changes and
 * payments are not part of this version (no payment provider is connected). */

import { toDate } from "../../lib/time";
import { api } from "../../lib/api";
import { Card, Loader, Pill, attempt, btn, hhmm, useLoad } from "../staff/kit";
import type { Billing } from "../staff/types";
import { Page } from "./AdminShell";

const STATUS: Record<string, { label: string; pill: string; note: string }> = {
  trial: { label: "Provë falas", pill: "bg-[#E3ECFB] text-status-new", note: "Po e provoni Tablio-n falas." },
  active: { label: "Aktiv", pill: "bg-[#DDF3E4] text-[#17703F]", note: "Abonimi është aktiv." },
  past_due: { label: "Pagesë e vonuar", pill: "bg-[#FCF0D6] text-[#9A5B00]", note: "Pagesa e fundit nuk është kryer – na shkruani që të mos ndërpritet shërbimi." },
  cancelled: { label: "Anuluar", pill: "bg-[#FDECEA] text-[#B42318]", note: "Abonimi është anuluar." },
  canceled: { label: "Anuluar", pill: "bg-[#FDECEA] text-[#B42318]", note: "Abonimi është anuluar." },
  suspended: { label: "Pezulluar", pill: "bg-[#FDECEA] text-[#B42318]", note: "Llogaria është pezulluar – na shkruani për ta riaktivizuar." },
};

const planName = (plan: string) => (plan ? plan.charAt(0).toUpperCase() + plan.slice(1).replace(/[_-]/g, " ") : "–");

const longDate = (d: Date) => d.toLocaleDateString("sq-AL", { day: "numeric", month: "long", year: "numeric" });

/** Whole days left until *iso* (0 on the last day, negative once past). */
export function daysLeft(iso: string, now = Date.now()): number {
  return Math.ceil((toDate(iso).getTime() - now) / 86_400_000);
}

export default function BillingPage() {
  const billing = useLoad<Billing>("/restaurant/billing");
  return (
    <Page title="Abonimi" sub="Plani dhe gjendja e abonimit të restorantit tuaj">
      <Loader state={billing} rows={2}>
        {(b) => {
          const st = STATUS[b.status] ?? { label: b.status, pill: "bg-guest-chip text-guest-ink", note: "" };
          const left = b.trial_ends_at ? daysLeft(b.trial_ends_at) : null;
          return (
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
              <Card>
                <div className="flex flex-col gap-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-[0.12em] text-guest-muted">Plani</span>
                      <p className="font-display text-4xl font-bold" data-testid="plan-name">
                        {planName(b.plan)}
                      </p>
                    </div>
                    <Pill className={st.pill}>{st.label}</Pill>
                  </div>
                  {st.note && <p className="text-[15px] text-guest-muted">{st.note}</p>}

                  <dl className="grid gap-3 sm:grid-cols-3">
                    <Stat label="Gjendja" value={st.label} />
                    <Stat
                      label={b.status === "trial" ? "Prova mbaron" : "Data e provës"}
                      value={b.trial_ends_at ? longDate(toDate(b.trial_ends_at)) : "–"}
                    />
                    <Stat label="Monedha" value={b.currency || "–"} />
                  </dl>

                  {b.status === "trial" && left !== null && (
                    <div className={`rounded-2xl px-4 py-3 text-[15px] font-semibold ${left <= 3 ? "bg-[#FCF0D6] text-[#9A5B00]" : "bg-[#F1FBD4] text-guest-ink"}`}>
                      {left > 1
                        ? `Edhe ${left} ditë provë falas.`
                        : left === 1
                          ? "Edhe 1 ditë provë falas."
                          : left === 0
                            ? "Prova falas mbaron sot."
                            : "Prova falas ka mbaruar – na shkruani për të vazhduar."}
                    </div>
                  )}
                </div>
              </Card>

              <div className="flex flex-col gap-4">
              <Card title="Ndryshimi i planit">
                <p className="text-[15px] text-guest-muted">
                  Ndryshimi i planit bëhet së shpejti – na shkruani. Në këtë version nuk mund të paguani apo të ndryshoni planin nga paneli; ekipi i Tablio-s e
                  bën për ju.
                </p>
              </Card>
              <SupportAccess />
              </div>
            </div>
          );
        }}
      </Loader>
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-guest-bg px-4 py-3">
      <dt className="text-xs font-semibold text-guest-muted">{label}</dt>
      <dd className="mt-0.5 font-bold">{value}</dd>
    </div>
  );
}

interface SupportSession {
  id: string;
  admin_email: string;
  reason: string;
  started_at: string;
  expires_at: string;
  ended_at: string | null;
  active: boolean;
}

/** Tablio support's access to this restaurant: who, why, until when – and "Ndërprite". */
function SupportAccess() {
  const sessions = useLoad<SupportSession[]>("/restaurant/support-sessions");
  return (
    <Card title="Qasja e ekipit të Tablio-s">
      <Loader state={sessions} rows={1}>
        {(list) =>
          list.length === 0 ? (
            <p className="text-[15px] text-guest-muted">Ekipi i Tablio-s nuk ka hyrë në panelin tuaj. Nëse hyn për t'ju ndihmuar, ju njoftojmë me email.</p>
          ) : (
            <ul className="divide-y divide-guest-line" aria-label="Qasjet e ekipit">
              {list.map((s) => (
                <li key={s.id} className="flex flex-col gap-1 py-2.5 text-[15px]">
                  <span className="flex items-center gap-2">
                    <Pill className={s.active ? "bg-[#C8F135] text-guest-ink" : "bg-guest-chip text-guest-muted"}>{s.active ? "Aktive" : "Mbaroi"}</Pill>
                    <span className="font-semibold">{s.admin_email}</span>
                  </span>
                  <span className="text-guest-muted">
                    {longDate(toDate(s.started_at))}, {hhmm(s.started_at)}–{hhmm(s.ended_at ?? s.expires_at)} · “{s.reason}”
                  </span>
                  {s.active && (
                    <button
                      type="button"
                      className={`${btn.danger} h-10 self-start`}
                      onClick={async () => {
                        if (await attempt(() => api.post(`/restaurant/support-sessions/${s.id}/end`, {}), "Qasja u ndërpre")) sessions.reload();
                      }}
                    >
                      Ndërprite qasjen
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Loader>
    </Card>
  );
}
