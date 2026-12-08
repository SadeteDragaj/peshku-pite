/* Admin routes: /:slug/admin/<section>. Each section checks its permission (Guard). */

import { Route } from "react-router-dom";
import { MANAGERS, RequireStaff } from "../staff/StaffShell";
import { AdminIndex, AdminLayout, Guard } from "./AdminShell";
import LivePage from "./LivePage";
import MenuPage from "./MenuPage";
import OrdersPage from "./OrdersPage";
import OverviewPage from "./OverviewPage";
import ReportsPage from "./ReportsPage";
import SettingsPage from "./SettingsPage";
import StaffPage from "./StaffPage";
import TablesPage from "./TablesPage";

const PAGES: [string, string, () => JSX.Element][] = [
  ["overview", "reports", OverviewPage],
  ["live", "reports", LivePage],
  ["menu", "edit_menu", MenuPage],
  ["tables", "manage_tables", TablesPage],
  ["orders", "orders_view", OrdersPage],
  ["staff", "staff_manage", StaffPage],
  ["reports", "reports", ReportsPage],
  ["settings", "edit_menu", SettingsPage],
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
