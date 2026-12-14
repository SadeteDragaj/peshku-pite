/* Manager panel (owners and managers see the same one): /:slug/manager/<section>. Each section checks its
 * permission (Guard). Old /:slug/admin/… links redirect here. */

import { Route } from "react-router-dom";
import { MANAGERS, RequireStaff } from "../staff/StaffShell";
import { AdminIndex, AdminLayout, Guard } from "./AdminShell";
import LivePage from "./LivePage";
import MenuPage from "./MenuPage";
import OrdersPage from "./OrdersPage";
import OverviewPage from "./OverviewPage";
import ReportsPage from "./ReportsPage";
import RoomsPage from "./RoomsPage";
import SettingsPage from "./SettingsPage";
import StaffPage from "./StaffPage";
import TablesPage from "./TablesPage";

const PAGES: [string, string, () => JSX.Element][] = [
  ["overview", "reports", OverviewPage],
  ["live", "reports", LivePage],
  ["rooms", "stays", RoomsPage],
  ["menu", "edit_menu", MenuPage],
  ["tables", "manage_tables", TablesPage],
  ["orders", "orders_view", OrdersPage],
  ["staff", "staff_manage", StaffPage],
  ["reports", "reports", ReportsPage],
  ["settings", "edit_menu", SettingsPage],
];

export const adminRoutes = (
  <Route
    path="manager"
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
