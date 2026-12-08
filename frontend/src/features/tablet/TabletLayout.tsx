/* Shell for /:slug/t/:number – links the tablet to its table, keeps data live, returns to the
 * attract screen when idle, and hosts the overlays that can open from any screen. */

import { useEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import AboutSheet from "./AboutSheet";
import ServiceSheet from "./ServiceSheet";
import { useSlug } from "../../lib/tenant";
import { connectRealtime } from "../../lib/realtime";
import { tableSocketUrl } from "../../lib/ws";
import { useTablet } from "./store";
import { cartCount } from "./pricing";
import { useTenant } from "../../lib/tenantConfig";
import { Icon, PoweredBy, RestaurantMark, Toast, outlineBtn, useT } from "./ui";

const IDLE_MS = 2 * 60 * 1000;
/** Only the restaurant's own tablets go back to the welcome screen; a guest's phone stays where it is. */
const KIOSK_QUERY = "(min-width: 900px)";
const isKiosk = () => typeof window.matchMedia !== "function" || window.matchMedia(KIOSK_QUERY).matches;

export default function TabletLayout() {
  const { number } = useParams();
  const slug = useSlug();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const t = useT();

  const phase = useTablet((s) => s.phase);
  const table = useTablet((s) => s.table);
  const panel = useTablet((s) => s.panel);
  const init = useTablet((s) => s.init);
  const conn = useTablet((s) => s.conn);
  const queuedCount = useTablet((s) => s.outbox.length);
  const restaurant = useTablet((s) => s.restaurant);
  // The configuration is loaded once for the page (TenantProvider); colours and font are on :root
  const tenant = useTenant();
  useEffect(() => useTablet.getState().setRestaurant(tenant.config), [tenant.config]);
  const reloadTenant = useRef(tenant.reload);
  reloadTenant.current = tenant.reload;

  const tableNumber = Number(number);
  const home = `/${slug}/t/${tableNumber}`;

  // 1. Link to the table. The key arrives once via ?key=… and is then remembered.
  useEffect(() => {
    if (!Number.isInteger(tableNumber) || tableNumber < 1) return;
    const key = search.get("key");
    void init(slug, tableNumber, key);
    if (key) {
      search.delete("key");
      setSearch(search, { replace: true }); // don't leave the key on screen
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, tableNumber]);

  // 2. Live updates for this table (replayed after a reconnect), plus a slow poll as a safety net.
  useEffect(() => {
    if (!table) return;
    const s = useTablet.getState;
    const reload = () => {
      void s().refreshTab();
      void s().refreshRequests();
      void s().loadMenu();
    };
    const live = connectRealtime({
      url: () => tableSocketUrl(s().slug, table.number, s().key ?? ""),
      onResync: reload,
      onState: (conn) => s().setConn(conn),
      onEvent: (evt: Record<string, any>) => {
        if (evt.event === "menu_changed") void s().loadMenu();
        if (evt.event === "branding_changed") void reloadTenant.current();
        const tableId = evt.table_id ?? evt.order?.table_id ?? evt.request?.table_id;
        if (tableId !== table.id) return;
        if (evt.event === "table_cleared") {
          void s().resetSession().then(() => navigate(home, { replace: true }));
        } else if (String(evt.event).startsWith("order")) {
          void s().refreshTab();
        } else if (String(evt.event).startsWith("service_request")) {
          void s().refreshRequests();
        }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table?.id]);

  // 2b. "Ordering" on the waiters' floor map: report when the basket fills or empties, and every
  // few minutes while the guest keeps choosing (the server throttles).
  useEffect(() => {
    if (!table) return;
    let last = -1;
    let at = 0;
    const report = (count: number) => {
      const changed = (count > 0) !== (last > 0) || last === -1;
      if (changed || (count > 0 && Date.now() - at > 4 * 60_000)) {
        if (last === -1 && count === 0) return void (last = 0); // nothing to say on arrival
        useTablet.getState().reportActivity(count);
        at = Date.now();
      }
      last = count;
    };
    report(cartCount(useTablet.getState().cart));
    const unsub = useTablet.subscribe((st) => report(cartCount(st.cart)));
    return unsub;
  }, [table?.id]);

  // 3. Idle → back to the attract screen (the cart is kept).
  const lastTouch = useRef(Date.now());
  useEffect(() => {
    const touch = () => (lastTouch.current = Date.now());
    window.addEventListener("pointerdown", touch);
    const timer = window.setInterval(() => {
      const onAttract = location.pathname.replace(/\/$/, "") === home;
      if (!onAttract && isKiosk() && Date.now() - lastTouch.current > IDLE_MS) {
        useTablet.getState().setPanel(null);
        navigate(home);
      }
    }, 10_000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.clearInterval(timer);
    };
  }, [location.pathname, home, navigate]);

  if (phase === "unavailable" || tenant.status === "inactive" || tenant.status === "missing") {
    return (
      <Fullscreen>
        {restaurant && <RestaurantMark size={72} />}
        <h1 className="font-display text-[32px] font-medium tracking-[-0.02em] md:text-[40px]">{t.unavailableTitle}</h1>
        <p className="max-w-md text-lg text-guest-muted">{t.unavailableBody}</p>
        <button onClick={() => void init(slug, tableNumber, null)} className={`${outlineBtn} h-14 px-6 text-lg`}>
          {t.retry}
        </button>
        <PoweredBy className="absolute bottom-6" />
      </Fullscreen>
    );
  }
  if (phase === "badKey") {
    return (
      <Fullscreen>
        <RestaurantMark size={72} />
        <h1 className="font-display tracking-[-0.02em] text-[32px] font-medium">{t.keyInvalid}</h1>
        <p className="max-w-md text-lg text-guest-muted">{t.keyInvalidBody}</p>
      </Fullscreen>
    );
  }
  if (phase === "loading" || !table) {
    return (
      <Fullscreen>
        {restaurant ? <RestaurantMark size={72} /> : <span className="h-[72px] w-[72px] animate-pulse rounded-card bg-guest-chip" />}
        <p role="status" className="text-lg text-guest-muted">
          {phase === "offline" ? t.offline : t.loadingMenu}
        </p>
      </Fullscreen>
    );
  }

  return (
    <div className="kiosk h-dvh w-full overflow-hidden bg-guest-bg font-sans text-guest-ink">
      <Outlet />
      {panel === "service" && <ServiceSheet />}
      {panel === "about" && <AboutSheet />}
      {phase !== "offline" && (conn === "reconnecting" || conn === "offline" || queuedCount > 0) && (
        <div
          role="status"
          data-testid="conn-banner"
          className="fixed left-1/2 top-4 z-50 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-full bg-guest-ink px-5 py-2.5 text-[15px] font-semibold text-guest-card"
        >
          <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-full bg-status-preparing" />
          {conn === "live" ? t.queuedTitle : t.reconnecting}
        </div>
      )}
      {phase === "offline" && (
        <div className="fixed left-1/2 top-4 z-50 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-full bg-guest-ink px-5 py-2.5 text-[15px] font-semibold text-guest-card">
          <Icon.Info size={18} /> {t.offline}
        </div>
      )}
      <Toast />
    </div>
  );
}

function Fullscreen({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={style}
      className="kiosk relative flex h-dvh w-full flex-col items-center justify-center gap-4 bg-guest-bg p-6 text-center text-guest-ink md:p-10"
    >
      {children}
    </div>
  );
}
