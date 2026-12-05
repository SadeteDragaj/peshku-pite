/* What people see when the link is shaky: the staff badge and the tablet's queued orders. */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import StatusScreen from "./features/tablet/StatusScreen";
import { useTablet } from "./features/tablet/store";
import type { CartLine, MenuItem } from "./features/tablet/types";
import { ConnBadge } from "./features/staff/StaffShell";

afterEach(cleanup);

describe("staff connection badge", () => {
  it.each([
    ["live", "Live"],
    ["reconnecting", "Po rilidhet…"],
    ["offline", "Pa internet"],
    ["connecting", "Po lidhet…"],
  ] as const)("%s", (state, label) => {
    render(<ConnBadge conn={state} />);
    const badge = screen.getByTestId("conn-badge");
    expect(badge.dataset.state).toBe(state);
    expect(badge.textContent).toBe(label);
  });
});

describe("tablet status screen", () => {
  const item = { id: "m-1", name: "Levrek", name_en: "Sea bass", price: 12, sizes: [], addons: [] } as unknown as MenuItem;
  const line: CartLine = { uid: "l1", item, qty: 2, size: "", addonIds: [], chips: [], note: "" };

  it("shows an order still waiting on the tablet, and a later refusal", () => {
    useTablet.setState({
      tab: { orders: [], total: 0 } as never,
      tableNumber: 7,
      lang: "sq",
      outbox: [{ key: "t7-abc", body: {}, lines: [line], createdAt: Date.now(), attempts: 3 }],
      rejected: true,
    });
    render(
      <MemoryRouter>
        <StatusScreen />
      </MemoryRouter>,
    );
    const queued = screen.getByTestId("queued-order");
    expect(queued.textContent).toContain("Në pritje të lidhjes");
    expect(queued.textContent).toContain("2× Levrek");
    expect(queued.textContent).toContain("€24.00");
    expect(screen.getByRole("alert").textContent).toContain("nuk u pranua");
    expect(screen.queryByText(/S'keni porositur|noOrders/)).toBeNull();
  });
});
