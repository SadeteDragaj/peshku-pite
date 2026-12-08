/* Staff screens in the editorial design: the Tablio look (Fraunces, stone, olive) whatever the
 * restaurant's branding, olive main actions and switches, hairline free tables. */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_STATE, Toggle, btn } from "./features/staff/kit";

afterEach(cleanup);

describe("staff look", () => {
  it("main actions and switches are olive; outlines are hairlines", () => {
    expect(btn.primary).toContain("bg-tablio-olive");
    expect(btn.primary).toContain("text-tablio-olive-ink");
    expect(btn.outline).toContain("border-guest-line");
    render(<Toggle on onChange={() => {}} label="Aktive" />);
    expect(screen.getByRole("switch", { name: "Aktive" }).className).toContain("bg-tablio-olive");
  });

  it("free tables are quiet; tables that need someone stand out", () => {
    expect(TABLE_STATE.free.tile).toContain("border border-guest-line");
    expect(TABLE_STATE.calling.tile).toContain("border-2 border-status-alert");
    expect(TABLE_STATE.bill.tile).toContain("border-2 border-status-bill");
  });
});
