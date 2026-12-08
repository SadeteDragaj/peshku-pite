/* Staff: accounts, invites and roles (reused from the former manager board), and guest reviews. */

import { useState } from "react";
import { Reviews, Staff } from "../manager/ManagerBoard";
import { useLiveReload } from "../staff/kit";
import { Page } from "./AdminShell";

export default function StaffPage() {
  const [tab, setTab] = useState<"staff" | "reviews">("staff");
  // Bumped on live staff / table events so the list refetches
  const [tick, setTick] = useState(0);
  useLiveReload(
    () => setTick((t) => t + 1),
    (e) => e.event === "staff_changed" || e.event === "table_transferred",
  );
  return (
    <Page
      title="Stafi"
      sub="Ftoni kamarierët dhe kuzhinën, caktoni rolet, shihni vlerësimet e mysafirëve."
      actions={
        <div role="tablist" aria-label="Seksioni" className="flex gap-1 rounded-xl bg-guest-chip p-1">
          {(
            [
              ["staff", "Stafi & ftesat"],
              ["reviews", "Vlerësimet"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`h-10 rounded-lg px-4 text-sm font-semibold ${tab === k ? "bg-tablio-card shadow-sm" : "text-guest-muted"}`}>
              {label}
            </button>
          ))}
        </div>
      }
    >
      {tab === "staff" ? <Staff tick={tick} /> : <Reviews />}
    </Page>
  );
}
