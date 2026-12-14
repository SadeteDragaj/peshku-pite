/* The first screen after scanning the room's QR code: the guest confirms their last name. */

import { useState, type FormEvent } from "react";
import { useTenant } from "../../lib/tenantConfig";
import { textFor } from "./i18n";
import { useHotel, type VerifyError } from "./store";
import { dayPart } from "./time";
import { Brand, LangSwitch, Photo, PoweredBy, Title, primaryBtn, useNow, useT, useZone } from "./ui";

export default function WelcomeScreen() {
  const t = useT();
  const zone = useZone();
  const now = useNow();
  const { config, settings } = useTenant();
  const number = useHotel((s) => s.number);
  const lang = useHotel((s) => s.lang);
  const ended = useHotel((s) => s.ended);
  const verify = useHotel((s) => s.verify);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VerifyError | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    const problem = await verify(name);
    setBusy(false);
    setError(problem);
  };

  const message = error ? { wrong: t.errWrong, locked: t.errLocked, offline: t.errOffline }[error] : "";
  const field = "h-[52px] w-full rounded-g-sm border border-guest-line px-3.5 text-[17px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-guest-accent";

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-guest-ink px-6 pb-7 pt-5 text-guest-bg">
      {config?.cover_image_url && (
        <>
          <Photo url={config.cover_image_url} eager className="absolute inset-0 !bg-transparent" />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-guest-ink/60 via-guest-ink/45 to-guest-ink/90" />
        </>
      )}
      <div className="relative flex items-center justify-between gap-4">
        <Brand />
        <LangSwitch onDark />
      </div>
      <div className="relative mt-auto pt-16">
        <p className="label-caps !font-medium opacity-80">{t.greeting[dayPart(now, zone)]}</p>
        <Title className="mb-3 mt-2.5 text-[44px]">{t.welcomeTo(config?.name ?? "")}</Title>
        <p className="mb-7 max-w-[40ch] text-[16px] leading-relaxed opacity-85">{textFor(settings.guest.intro, lang) || t.welcomeBody}</p>
        {ended && (
          <p role="status" className="mb-4 rounded-g-sm bg-guest-bg/15 p-4 text-[14px] leading-relaxed">
            {t.stayEnded}
          </p>
        )}
        <form onSubmit={submit} className="flex flex-col gap-3.5 rounded-g-md bg-guest-bg p-5 text-guest-ink">
          <div className="flex gap-3">
            <label className="w-[104px] flex-none text-[13px] text-guest-muted">
              {t.room}
              <input value={number} readOnly tabIndex={-1} className={`${field} mt-1.5 bg-guest-chip font-semibold text-guest-ink`} />
            </label>
            <label className="min-w-0 flex-1 text-[13px] text-guest-muted">
              {t.lastName}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="family-name"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                maxLength={80}
                aria-invalid={error === "wrong"}
                aria-describedby="verify-help"
                className={`${field} mt-1.5 bg-guest-card text-guest-ink`}
              />
            </label>
          </div>
          <p id="verify-help" role={message ? "alert" : undefined} className={`text-[13px] leading-relaxed ${message ? "text-guest-error" : "text-guest-muted"}`}>
            {message || t.lastNameHint}
          </p>
          <button type="submit" disabled={busy || !name.trim()} className={primaryBtn}>
            {busy ? t.checking : t.continue}
          </button>
        </form>
        <PoweredBy className="mt-5 opacity-75" />
      </div>
    </div>
  );
}
