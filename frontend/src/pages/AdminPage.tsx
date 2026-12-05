/* /admin – Tablio platform (super-admin). English UI. The full console comes with onboarding (Phase 7). */

import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { ApiError, api, isLoggedIn, logout } from "../lib/api";

interface PlatformRestaurant {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan: string;
  is_demo: boolean;
  created_at: string;
  branches: number;
  members: number;
  orders: number;
}

export default function AdminPage() {
  const [rows, setRows] = useState<PlatformRestaurant[] | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    api.get<PlatformRestaurant[]>("/platform/restaurants").then(setRows, (e) => {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setDenied(true);
    });
  }, []);

  if (!isLoggedIn() || denied) return <Navigate to="/login?next=/admin" replace />;

  return (
    <div className="min-h-screen bg-tablio-bg text-tablio-ink">
      <header className="flex h-16 items-center gap-4 border-b border-tablio-line bg-white px-6">
        <span className="font-display text-lg font-extrabold">tablio</span>
        <span className="rounded-full bg-tablio-lime px-3 py-1 text-sm font-bold">Platform admin</span>
        <span className="flex-1" />
        <Link to="/login" onClick={() => logout()} className="text-sm font-semibold text-tablio-muted">
          Sign out
        </Link>
      </header>
      <main className="mx-auto flex max-w-[1100px] flex-col gap-4 p-6">
        <h1 className="font-display text-3xl font-extrabold">Restaurants</h1>
        <div className="overflow-x-auto rounded-2xl border border-tablio-line bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-tablio-line text-tablio-muted">
              <tr>
                {["Restaurant", "Slug", "Status", "Plan", "Branches", "Members", "Orders"].map((h) => (
                  <th key={h} className="px-4 py-3 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => (
                <tr key={r.id} className="border-b border-tablio-line last:border-0">
                  <td className="px-4 py-3 font-bold">
                    {r.name} {r.is_demo && <span className="ml-1 rounded bg-tablio-bg px-2 py-0.5 text-xs">demo</span>}
                  </td>
                  <td className="px-4 py-3 font-mono">{r.slug}</td>
                  <td className="px-4 py-3">{r.status}</td>
                  <td className="px-4 py-3">{r.plan}</td>
                  <td className="px-4 py-3 tabular-nums">{r.branches}</td>
                  <td className="px-4 py-3 tabular-nums">{r.members}</td>
                  <td className="px-4 py-3 tabular-nums">{r.orders}</td>
                </tr>
              ))}
              {rows?.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-tablio-muted">
                    No restaurants yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
