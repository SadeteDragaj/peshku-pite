/* What the room can ask for. Only what the staff screens can receive today: someone to come to the
 * room, and water. */

import { useState } from "react";
import { toMs } from "../../lib/time";
import { Icon } from "../tablet/ui";
import type { RequestKind } from "../tablet/types";
import { useHotel } from "./store";
import { clock } from "./time";
import { PageTop, TabBar, Title, panel, primaryBtn, quietBtn, useHome, useT, useZone } from "./ui";

export default function RequestsScreen() {
  const t = useT();
  const home = useHome();
  const number = useHotel((s) => s.number);
  return (
    <div className="pb-[190px]">
      <PageTop to={home}>
        {t.room} {number}
      </PageTop>
      <Title className="px-5 text-[40px]">{t.howCanWeHelp}</Title>
      <p className="mt-2 px-5 text-[15px] leading-relaxed text-guest-muted">{t.helpSub}</p>
      <div className="mt-6 flex flex-col gap-3 px-5">
        <Ask kind="waiter" icon={<Icon.Concierge size={26} />} title={t.callUs} sub={t.callUsSub} />
        <Ask kind="water" icon={<Icon.Water size={26} />} title={t.water} sub={t.waterSub} />
      </div>
      <TabBar />
    </div>
  );
}

function Ask({ kind, icon, title, sub }: { kind: RequestKind; icon: JSX.Element; title: string; sub: string }) {
  const t = useT();
  const zone = useZone();
  const open = useHotel((s) => s.requests.find((r) => r.kind === kind));
  const askFor = useHotel((s) => s.askFor);
  const cancelRequest = useHotel((s) => s.cancelRequest);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const tap = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await (open ? cancelRequest(kind) : askFor(kind));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <section aria-label={title} className={`${panel} p-5`}>
      <div className="flex gap-4">
        <span className="flex-none pt-0.5 text-guest-accent">{icon}</span>
        <div>
          <h2 className="font-display text-[24px] font-semibold leading-tight">{title}</h2>
          <p className="mt-1 text-[14px] leading-relaxed text-guest-muted">{sub}</p>
        </div>
      </div>
      {open && (
        <p role="status" className="mt-4 flex items-center gap-2 text-[14px] font-semibold text-guest-ok">
          <Icon.Check size={18} /> {t.askedAt(clock(toMs(open.created_at), zone))}
        </p>
      )}
      {failed && (
        <p role="alert" className="mt-4 text-[14px] text-guest-error">
          {t.errRequest}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => void tap()} className={`${open ? quietBtn : primaryBtn} mt-4 w-full`}>
        {open ? t.cancel : t.ask}
      </button>
    </section>
  );
}
