/* Admin routes: /:slug/admin/<section>. Each section checks its permission (Guard). */

import { Route } from "react-router-dom";
import { MANAGERS, RequireStaff } from "../staff/StaffShell";
import { AdminIndex, AdminLayout, Guard } from "./AdminShell";
import BillingPage from "./BillingPage";
import BrandingPage from "./BrandingPage";
import LivePage from "./LivePage";
import MenuPage from "./MenuPage";
import OrdersPage from "./OrdersPage";
import ReportsPage from "./ReportsPage";
import StaffPage from "./StaffPage";
import TablesPage from "./TablesPage";
import MakeItYoursPage from "./MakeItYoursPage";

const PAGES: [string, string, () => JSX.Element][] = [
  ["live", "reports", LivePage],
  ["menu", "edit_menu", MenuPage],
  ["tables", "manage_tables", TablesPage],
  ["orders", "orders_view", OrdersPage],
  ["staff", "staff_manage", StaffPage],
  ["reports", "reports", ReportsPage],
  ["branding", "branding", BrandingPage],
  ["billing", "billing", BillingPage],
  ["make-it-yours", "branding", MakeItYoursPage], // the demo only
];

export const adminRoutes = (
  <Route
    path="admin"
    element={
      <RequireStaff roles={MANAGERS}>
        <AdminLayout />
      </RequireStaff>
    }
  >
    <Route index element={<AdminIndex />} />
    {PAGES.map(([path, perm, Component]) => (
      <Route
        key={path}
        path={path}
        element={
          <Guard perm={perm}>
            <Component />
          </Guard>
        }
      />
    ))}
  </Route>
);
