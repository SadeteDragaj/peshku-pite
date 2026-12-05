/* Waiter page – wraps the WaiterDashboard feature module. */
import { WaiterDashboard } from "../features/waiter";
import { RequireStaff, MANAGERS } from "../features/staff/StaffShell";

export default function WaiterPage() {
  return (
    <RequireStaff roles={["waiter", ...MANAGERS]}>
      <WaiterDashboard />
    </RequireStaff>
  );
}
