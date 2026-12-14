/* Shell for /:slug/t/:number in a hotel: reads the room's key from the QR link, asks for the last
 * name until the phone is signed in to the stay, keeps everything live, and frames the pages. */

import { useEffect, useRef, type ReactNode } from "react";
import { Outlet, useLocation, useParams, useSearchParams } from "react-router-dom";
import { connectRealtime } from "../../lib/realtime";
import { useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import { tableSocketUrl } from "../../lib/ws";
import { useHotel } from "./store";
import { Brand, PoweredBy, Title, quietBtn, useT } from "./ui";
import WelcomeScreen from "./WelcomeScreen";

export default function HotelLayout() {
  const number = Number(useParams().number);
  const slug = useSlug();
  const [search, setSearch] = useSearchParams();
  const { pathname } = useLocation();
  const t = useT();
  const tenant = useTenant();
  const reloadTenant = useRef(tenant.reload);
  reloadTenant.current = tenant.reload;

  const phase = useHotel((s) => s.phase);
  const token = useHotel((s) => s.stay?.stay_token);
  const lang = useHotel((s) => s.lang);
  const conn = useHotel((s) => s.conn);
  const queued = useHotel((s) => s.outbox.length);
  const toast = useHotel((s) => s.toast);
  const rejected = useHotel((s) => s.rejected);
  const init = useHotel((s) => s.init);

  // 1. The key arrives once via ?key=… and is then remembered.
  useEffect(() => {
    if (!Number.isInteger(number) || number < 1) return;
    const key = search.get("key");
    void init(slug, number, key);
    if (key) {
      search.delete("key");
      setSearch(search, { replace: true }); // don't leave the key on screen
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, number]);

  // 2. Live while signed in, plus a slow poll as a safety net (it also notices the check-out time).
  useEffect(() => {
    if (!token) return;
    const s = useHotel.getState;
    const reload = () => {
      void s().refreshStay();
      void s().refreshAll();
    };
    const live = connectRealtime({
      url: () => tableSocketUrl(s().slug, s().number, s().key ?? "", token),
      onResync: reload,
      onState: (c) => s().setConn(c),
      onEvent: (evt) => {
        const event = String(evt.event);
        if (event === "menu_changed") void s().loadMenu();
        else if (event === "branding_changed") void reloadTenant.current();
        else if (event === "table_cleared") void s().refreshStay(); // checked out: the token no longer works
        else if (event === "ordering_paused") void s().refreshRoom();
        else if (event.startsWith("order")) void s().refreshTab();
        else if (event.startsWith("service_request")) void s().refreshRequests();
      },
    });
    const poll = window.setInterval(reload, 60_000);
    const online = () => s().retryQueued();
    window.addEventListener("online", online);
    return () => {
      live.close();
      window.clearInterval(poll);
      window.removeEventListener("online", online);
    };
  }, [token]);

  // 3. A new page starts at its top (the menu puts itself back where the guest was).
  useEffect(() => {
    if (!/\/menu\/?$/.test(pathname)) document.documentElement.scrollTop = 0;
  }, [pathname]);

  let page: ReactNode;
  if (phase === "unavailable" || tenant.status === "inactive" || tenant.status === "missing") {
    page = (
      <Message title={t.unavailableTitle} body={t.unavailableBody}>
        <button type="button" onClick={() => void init(slug, number, null)} className={quietBtn}>
          {t.retry}
        </button>
      </Message>
    );
  } else if (phase === "badKey") page = <Message title={t.badKeyTitle} body={t.badKeyBody} />;
  else if (phase === "verify") page = <WelcomeScreen />;
  else if (!token) {
    page = (
      <div role="status" className="flex min-h-dvh items-center justify-center p-8 text-guest-muted">
        {phase === "offline" ? t.offline : t.loading}
      </div>
    );
  } else page = <Outlet />;

  const lost = !!token && (phase === "offline" || conn === "reconnecting" || conn === "offline");
  return (
    <div lang={lang} className="kiosk min-h-dvh bg-guest-bg font-sans lining-nums text-guest-ink">
      <div className="relative mx-auto min-h-dvh w-full max-w-[560px]">{page}</div>
      {(lost || (!!token && queued > 0)) && (
        <div role="status" className="fixed left-1/2 top-3 z-50 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-pill bg-guest-ink px-4 py-2.5 text-[14px] font-medium text-guest-bg shadow-lift">
          <span className="h-2 w-2 flex-none animate-pulse rounded-full bg-status-preparing" />
          {lost ? t.offline : t.queued}
        </div>
      )}
      {rejected && (
        <div role="alert" className="fixed inset-x-3 top-3 z-50 mx-auto flex max-w-[520px] items-center gap-3 rounded-g-sm bg-guest-error-tint p-4 text-[14px] text-guest-error shadow-lift">
          <span className="flex-1">{t.rejected}</span>
          <button type="button" onClick={() => useHotel.getState().dismissRejected()} className="min-h-[44px] px-2 font-semibold underline">
            {t.ok}
          </button>
        </div>
      )}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4">
        {toast && <span className="animate-pip-fade rounded-pill bg-guest-ink px-5 py-3 text-[14px] font-medium text-guest-bg shadow-lift">{toast}</span>}
      </div>
    </div>
  );
}

function Message({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col px-6 py-8">
      <Brand />
      <div className="flex flex-1 flex-col items-start justify-center gap-4">
        <Title>{title}</Title>
        <p className="max-w-sm text-[16px] leading-relaxed text-guest-muted">{body}</p>
        {children}
      </div>
      <PoweredBy className="text-guest-muted" />
    </div>
  );
}
