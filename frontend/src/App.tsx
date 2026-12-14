/* Routes. Every restaurant screen lives under /:slug/… and gets that tenant's configuration
 * (TenantProvider: colours, font, title, favicon, features). Pre-tenancy URLs ask the server
 * which tenant they belong to and redirect there, so printed QR codes and paired tablets keep
 * working. */

import { Suspense, lazy, useEffect, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from "react-router-dom";
import HomePage from "./pages/HomePage";
import KitchenPage from "./pages/KitchenPage";
import LoginPage from "./pages/LoginPage";
import WaiterPage from "./pages/WaiterPage";
import InventoryPage from "./pages/InventoryPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import PairPage from "./pages/PairPage";
import AdminPage from "./pages/AdminPage";
import { NewRestaurant, RestaurantPage } from "./features/platform/PlatformConsole";
import {
  AttractScreen,
  BillScreen,
  MenuScreen,
  RatingScreen,
  ReviewScreen,
  StatusScreen,
  TabletLayout,
} from "./features/tablet";
import { api } from "./lib/api";
import { legacySlug, rememberLegacySlug, setCurrentSlug } from "./lib/tenant";
import { TenantProvider, useTenant, type FeatureName, type TenantConfig } from "./lib/tenantConfig";
import { adminRoutes } from "./features/admin";

/** Records the restaurant of the current URL for the API client and loads its configuration. */
function TenantRoute() {
  const { slug } = useParams();
  setCurrentSlug(slug ?? null); // synchronous, so the first requests already carry it
  useEffect(() => () => setCurrentSlug(null), []);
  return (
    <TenantProvider slug={slug ?? null}>
      <TenantGate />
    </TenantProvider>
  );
}

/** A switched-off or unknown restaurant: one plain page instead of broken screens. */
function TenantGate() {
  const { status } = useTenant();
  const { pathname } = useLocation();
  // The guest tablet shows its own "unavailable" screen (and keeps its queued orders)
  if (/^\/[^/]+\/t\//.test(pathname)) return <Outlet />;
  if (status === "missing" || status === "inactive") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-tablio-bg p-8 text-center text-tablio-ink">
        <h1 className="font-serif tracking-[-0.015em] text-3xl font-medium">
          {status === "inactive" ? "Ky restorant nuk është aktiv" : "Restoranti nuk u gjet"}
        </h1>
        <p className="max-w-md text-tablio-muted">
          {status === "inactive"
            ? "Faqja është çaktivizuar përkohësisht. / This restaurant is currently unavailable."
            : "Kontrolloni adresën. / Check the address."}
        </p>
      </div>
    );
  }
  return <Outlet />;
}

const hotel = (name: keyof typeof import("./features/hotel")) =>
  lazy(() => import("./features/hotel").then((m) => ({ default: m[name] })));
const HotelLayout = hotel("HotelLayout");
const HotelHome = hotel("HomeScreen");
const HotelMenu = hotel("MenuScreen");
const HotelDish = hotel("DishScreen");
const HotelCart = hotel("CartScreen");
const HotelTracking = hotel("TrackingScreen");
const HotelRequests = hotel("RequestsScreen");
const HotelStay = hotel("StayScreen");

/** The guest app at /:slug/t/:number: a hotel's rooms get features/hotel, everyone else the table
 * tablet. Without the page in the venue's app (a bill in a hotel, a stay in a restaurant): home. */
export function ByVenue({ restaurant, hotel }: { restaurant?: JSX.Element; hotel?: JSX.Element }) {
  const { config, status, settings } = useTenant();
  const { slug, number } = useParams();
  const loading = <div role="status" aria-label="Tablio" className="min-h-dvh bg-tablio-bg" />;
  // First visit: which app it is isn't known until the configuration is here
  if (!config && status === "loading") return loading;
  const screen = settings.venue === "hotel" ? hotel : restaurant;
  return screen ? <Suspense fallback={loading}>{screen}</Suspense> : <Navigate to={`/${slug}/t/${number}`} replace />;
}

/** A screen for a feature the tenant has switched off: say so instead of a broken page. */
export function RequireFeature({ name, children }: { name: FeatureName; children: JSX.Element }) {
  const { features, status } = useTenant();
  if (status === "loading" || features[name]) return children;
  return (
    <div className="flex min-h-dvh items-center justify-center bg-tablio-bg p-8 text-center text-tablio-muted">
      Kjo veçori është e çaktivizuar për restorantin tuaj.
    </div>
  );
}

/** /kitchen → /<legacy tenant>/kitchen, /t/7/menu?key=… → /<legacy tenant>/t/7/menu?key=…
 * The server knows which tenant the pre-tenancy URLs belong to (GET /api/guest/restaurant). */
export function LegacyRedirect() {
  const { pathname, search, hash } = useLocation();
  const [slug, setSlug] = useState<string | null>(() => legacySlug());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (slug) return;
    let retry: number | undefined;
    const ask = () =>
      api.get<TenantConfig>("/guest/restaurant").then(
        (config) => {
          rememberLegacySlug(config.slug);
          setSlug(config.slug);
        },
        () => {
          setFailed(true);
          retry = window.setTimeout(ask, 5000); // offline tablet: keep asking
        },
      );
    void ask();
    return () => window.clearTimeout(retry);
  }, [slug]);
  if (slug) return <Navigate to={`/${slug}${pathname}${search}${hash}`} replace />;
  return (
    <div className="flex min-h-dvh items-center justify-center bg-tablio-bg p-8 text-tablio-muted" role="status">
      {failed ? "Pa lidhje me serverin – po provojmë sërish…" : "Duke u ngarkuar…"}
    </div>
  );
}

/** /:slug/admin/<section> (the panel's former address) → /:slug/manager/<section>, query kept. */
export function OldAdminRedirect() {
  const { slug = "", "*": rest = "" } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/${slug}/manager${rest ? `/${rest}` : ""}${search}`} replace />;
}

const STAFF_SCREENS = ["kitchen", "waiter", "manager", "menu-manager", "inventory", "analytics"];

export default function App() {
  return (
    <Routes>
      {/* Outside any /:slug: on a tenant's own subdomain these get its look too */}
      <Route
        element={
          <TenantProvider slug={null}>
            <Outlet />
          </TenantProvider>
        }
      >
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/admin/new" element={<NewRestaurant />} />
        <Route path="/admin/t/:id" element={<RestaurantPage />} />
      </Route>

      {/* Pre-tenancy URLs */}
      <Route path="/t/:number/*" element={<LegacyRedirect />} />
      {STAFF_SCREENS.map((s) => (
        <Route key={s} path={`/${s}`} element={<LegacyRedirect />} />
      ))}

      <Route path="/:slug" element={<TenantRoute />}>
        <Route path="kitchen" element={<KitchenPage />} />
        <Route path="waiter" element={<WaiterPage />} />
        {/* Owners and managers: one manager panel. Older URLs (/admin/…, /menu-manager) land in it. */}
        {adminRoutes}
        <Route path="admin/*" element={<OldAdminRedirect />} />
        <Route path="menu-manager" element={<Navigate to="../manager/menu" replace />} />
        <Route
          path="inventory"
          element={
            <RequireFeature name="inventory">
              <InventoryPage />
            </RequireFeature>
          }
        />
        <Route
          path="analytics"
          element={
            <RequireFeature name="analytics">
              <AnalyticsPage />
            </RequireFeature>
          }
        />
        {/* Kitchen displays and table tablets: enter the code from the manager board */}
        <Route path="pair" element={<PairPage />} />

        {/* Guests – open /:slug/t/7?key=… once to link the device. A hotel's "tables" are rooms. */}
        <Route path="t/:number" element={<ByVenue restaurant={<TabletLayout />} hotel={<HotelLayout />} />}>
          <Route index element={<ByVenue restaurant={<AttractScreen />} hotel={<HotelHome />} />} />
          <Route path="menu" element={<ByVenue restaurant={<MenuScreen />} hotel={<HotelMenu />} />} />
          <Route path="review" element={<ByVenue restaurant={<ReviewScreen />} hotel={<HotelCart />} />} />
          <Route path="status" element={<ByVenue restaurant={<StatusScreen />} hotel={<HotelTracking />} />} />
          <Route path="bill" element={<ByVenue restaurant={<BillScreen />} />} />
          <Route
            path="rating"
            element={
              <ByVenue
                restaurant={
                  <RequireFeature name="ratings">
                    <RatingScreen />
                  </RequireFeature>
                }
              />
            }
          />
          <Route path="dish/:itemId" element={<ByVenue hotel={<HotelDish />} />} />
          <Route path="requests" element={<ByVenue hotel={<HotelRequests />} />} />
          <Route path="stay" element={<ByVenue hotel={<HotelStay />} />} />
        </Route>
      </Route>
    </Routes>
  );
}
