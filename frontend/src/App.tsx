/* Routes. Every restaurant screen lives under /:slug/…; pre-tenancy URLs redirect into the
 * legacy restaurant so printed QR codes, paired tablets and bookmarks keep working. */

import { useEffect, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from "react-router-dom";
import HomePage from "./pages/HomePage";
import KitchenPage from "./pages/KitchenPage";
import LoginPage from "./pages/LoginPage";
import WaiterPage from "./pages/WaiterPage";
import InventoryPage from "./pages/InventoryPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import PairPage from "./pages/PairPage";
import InvitePage from "./pages/InvitePage";
import AdminPage from "./pages/AdminPage";
import { PlatformRestaurantPage } from "./features/platform/PlatformConsole";
import SignupPage from "./features/onboarding/SignupPage";
import OnboardingWizard from "./features/onboarding/OnboardingWizard";
import SuspendedPage from "./features/onboarding/SuspendedPage";
import { RequireStaff } from "./features/staff/StaffShell";
import {
  AttractScreen,
  BillScreen,
  MenuScreen,
  RatingScreen,
  ReviewScreen,
  StatusScreen,
  TabletLayout,
} from "./features/tablet";
import { LEGACY_SLUG, setCurrentSlug } from "./lib/tenant";
import { adminRoutes } from "./features/admin";
import DemoBar, { DemoStart } from "./features/demo/DemoBar";

/** Records the restaurant of the current URL for the API client. */
function TenantRoute() {
  const { slug } = useParams();
  setCurrentSlug(slug ?? null); // synchronous, so the first requests already carry it
  useEffect(() => () => setCurrentSlug(null), []);
  return <Outlet />;
}

/** /kitchen → /peshku-i-pite/kitchen, /t/7/menu?key=… → /peshku-i-pite/t/7/menu?key=… */
export function LegacyRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`/${LEGACY_SLUG}${pathname}${search}${hash}`} replace />;
}

const STAFF_SCREENS = ["kitchen", "waiter", "manager", "menu-manager", "inventory", "analytics"];

export default function App() {
  // The demo's role switcher signs in as someone else: remount the screens so they notice
  const [signIn, setSignIn] = useState(0);
  return (
    <>
      <DemoBar onSwitch={() => setSignIn((n) => n + 1)} />
      <AppRoutes key={signIn} />
    </>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/demo" element={<DemoStart />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/admin" element={<AdminPage />} />
      <Route path="/admin/r/:id" element={<PlatformRestaurantPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/invite/:token" element={<InvitePage />} />

      {/* Pre-tenancy URLs */}
      <Route path="/t/:number/*" element={<LegacyRedirect />} />
      {STAFF_SCREENS.map((s) => (
        <Route key={s} path={`/${s}`} element={<LegacyRedirect />} />
      ))}

      <Route path="/:slug" element={<TenantRoute />}>
        <Route path="kitchen" element={<KitchenPage />} />
        <Route path="waiter" element={<WaiterPage />} />
        {/* Owners and managers: the admin panel. The old screens' URLs land in it. */}
        {adminRoutes}
        {/* New owners: set-up wizard (steps 3–7 – sign-up at /signup is 1–2) */}
        <Route
          path="onboarding"
          element={
            <RequireStaff roles={["owner"]}>
              <OnboardingWizard />
            </RequireStaff>
          }
        />
        <Route path="suspended" element={<SuspendedPage />} />
        <Route path="manager" element={<Navigate to="../admin" replace />} />
        <Route path="menu-manager" element={<Navigate to="../admin/menu" replace />} />
        <Route path="inventory" element={<InventoryPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        {/* Kitchen displays and table tablets: enter the code from the manager board */}
        <Route path="pair" element={<PairPage />} />

        {/* Guest tablet on each table – open /:slug/t/7?key=… once to link the device */}
        <Route path="t/:number" element={<TabletLayout />}>
          <Route index element={<AttractScreen />} />
          <Route path="menu" element={<MenuScreen />} />
          <Route path="review" element={<ReviewScreen />} />
          <Route path="status" element={<StatusScreen />} />
          <Route path="bill" element={<BillScreen />} />
          <Route path="rating" element={<RatingScreen />} />
        </Route>
      </Route>
    </Routes>
  );
}
