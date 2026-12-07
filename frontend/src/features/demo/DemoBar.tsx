/* The dark bar on top of every screen of the demo restaurant (and only there): DEMO, the step,
 * one tab per role (each signs in as that role's demo account) and back / next through the tour.
 * /demo starts the tour at step 1, the guest tablet of table 7. */

import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { errText } from "../staff/kit";
import {
  ROLE_TABS,
  STEPS,
  demoInfo,
  firstStepOf,
  forgetDemoRole,
  saveStep,
  savedStep,
  signInAs,
  stepUrl,
  type DemoInfo,
  type DemoRole,
} from "./tour";

export const BAR_HEIGHT = 56;

const ICON: Record<DemoRole, string> = {
  guest: "M7 3h10v18H7zM11 18h2",
  kitchen: "M12 3c1 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 0-8z",
  waiter: "M4 17h16M6 17a6 6 0 0 1 12 0M12 8V6M10 21h4",
  manager: "M3 12h4l3-8 4 16 3-8h4",
  owner: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
};

const Icon = ({ d }: { d: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The demo, once loaded, when the current URL is inside it. */
function useDemoHere(): DemoInfo | null {
  const { pathname } = useLocation();
  const [info, setInfo] = useState<DemoInfo | null>(null);
  const first = pathname.split("/")[1] ?? "";
  useEffect(() => {
    let alive = true;
    void demoInfo().then((i) => alive && setInfo(i));
    return () => {
      alive = false;
    };
  }, []);
  return info && first === info.slug ? info : null;
}

export default function DemoBar({ onSwitch }: { onSwitch: () => void }) {
  const info = useDemoHere();
  const navigate = useNavigate();
  const [step, setStep] = useState(savedStep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { pathname } = useLocation();
  useEffect(() => setStep(savedStep()), [pathname]);

  // Staff screens fill the window: leave room for the bar
  useEffect(() => {
    document.documentElement.classList.toggle("demo-on", !!info);
    return () => document.documentElement.classList.remove("demo-on");
  }, [info]);

  if (!info) return null;

  async function go(i: number) {
    if (!info || busy) return;
    const s = STEPS[i];
    setBusy(true);
    setError("");
    try {
      await signInAs(s.role);
      setStep(i);
      saveStep(i);
      onSwitch(); // remount the screens so they pick up the new sign-in
      navigate(stepUrl(info, s));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const current = STEPS[step];
  const last = step === STEPS.length - 1;
  const next = last ? "Nga fillimi" : STEPS[step + 1].label;

  return (
    <header
      role="banner"
      aria-label="Demo"
      className="fixed inset-x-0 top-0 z-[60] flex items-center gap-3 bg-[#141518] px-4 text-white"
      style={{ height: BAR_HEIGHT }}
    >
      <span className="rounded-lg bg-[#C8F135] px-2.5 py-1 text-xs font-extrabold tracking-wider text-[#141518]">DEMO</span>
      <span className="hidden text-sm text-white/60 sm:inline">
        Hapi {step + 1}/{STEPS.length}
      </span>
      <nav aria-label="Rolet" role="tablist" className="mx-auto flex gap-1 overflow-x-auto rounded-2xl bg-white/10 p-1">
        {ROLE_TABS.map((t) => {
          const active = current.role === t.role;
          return (
            <button
              key={t.role}
              role="tab"
              aria-selected={active}
              disabled={busy}
              onClick={() => void go(firstStepOf(t.role))}
              className={`flex h-9 items-center gap-2 whitespace-nowrap rounded-xl px-3 text-sm font-semibold ${active ? "bg-white text-[#141518]" : "text-white/80 hover:bg-white/10"}`}
            >
              <Icon d={ICON[t.role]} />
              <span className="hidden md:inline">{t.label}</span>
            </button>
          );
        })}
      </nav>
      {error && (
        <span role="alert" className="hidden max-w-[220px] truncate text-xs text-red-300 lg:inline">
          {error}
        </span>
      )}
      {step > 0 && (
        <button aria-label="Hapi i mëparshëm" disabled={busy} onClick={() => void go(step - 1)} className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20">
          <Icon d="M15 6l-6 6 6 6" />
        </button>
      )}
      <button
        disabled={busy}
        onClick={() => void go(last ? 0 : step + 1)}
        className="flex h-10 items-center gap-1.5 rounded-xl bg-[#C8F135] px-4 text-sm font-bold text-[#141518]"
      >
        {next} <Icon d="M9 6l6 6-6 6" />
      </button>
    </header>
  );
}

/** /demo: start the tour at step 1 – table 7's tablet. */
export function DemoStart() {
  const navigate = useNavigate();
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let alive = true;
    void demoInfo().then((info) => {
      if (!alive) return;
      if (!info) return setMissing(true);
      forgetDemoRole();
      saveStep(0);
      navigate(stepUrl(info, STEPS[0]), { replace: true });
    });
    return () => {
      alive = false;
    };
  }, [navigate]);
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#141518] p-8 text-white">
      <p className="text-lg">{missing ? "Demo nuk është gati tani – provoni pas pak." : "Po hapet demo…"}</p>
    </main>
  );
}
