/* /:slug/suspended – where staff land when Tablio has suspended the restaurant. Nothing is
 * deleted; the owner can still see the subscription. */

import { Link } from "react-router-dom";
import { logout } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { btn, useMe } from "../staff/kit";

export default function SuspendedPage() {
  const slug = useSlug();
  const me = useMe();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-guest-bg p-6 text-guest-ink">
      <div role="alert" className="w-full max-w-md rounded-3xl border border-guest-line bg-white p-8 text-center">
        <p className="font-display text-2xl font-bold">Restoranti është pezulluar</p>
        <p className="mt-2 text-guest-muted">
          {me?.restaurant.name ?? "Ky restorant"} nuk mund të përdorë Tablio-n për momentin. Asnjë e dhënë nuk është fshirë. Pronari mund të kontaktojë ekipin e Tablio-s për ta
          riaktivizuar.
        </p>
        <div className="mt-6 flex flex-col gap-2">
          {me?.role === "owner" && (
            <Link to={tenantPath(slug, "admin/billing")} className={`${btn.primary} h-12`}>
              Shiko abonimin
            </Link>
          )}
          <Link to="/login" onClick={() => logout()} className={`${btn.outline} h-12`}>
            Dil
          </Link>
        </div>
      </div>
    </div>
  );
}
