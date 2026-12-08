/* "/" – on a tenant's own subdomain: its logo and the staff entry points (and, in DEMO_MODE, the
 * table links). Anywhere else: Tablio, with the way to sign in. Guests use the tablet on their
 * table (/:slug/t/:number). */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { tenantPath } from "../lib/tenant";
import { useTenant } from "../lib/tenantConfig";

interface DemoTable {
  number: number;
  device_key: string;
}

export default function HomePage() {
  const navigate = useNavigate();
  const { config, status } = useTenant();
  const [tables, setTables] = useState<DemoTable[]>([]);
  const slug = config?.slug;

  useEffect(() => {
    if (!slug) return;
    api.get<DemoTable[]>(`/guest/${slug}/demo/tables`).then(setTables, () => setTables([])); // 404 outside DEMO_MODE
  }, [slug]);

  if (!config) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-tablio-bg p-8 text-center text-tablio-ink">
        <span className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-tablio-ink" aria-hidden="true">
            <span className="h-5 w-5 rounded-full bg-tablio-olive" />
          </span>
          <span className="font-serif tracking-[-0.015em] text-4xl font-medium">tablio</span>
        </span>
        {status !== "loading" && (
          <Link to="/login" className="flex h-14 items-center rounded-full bg-tablio-olive px-8 text-lg font-semibold text-tablio-olive-ink">
            Hyrja e stafit
          </Link>
        )}
      </div>
    );
  }

  const menuPath = (t: DemoTable) => tenantPath(config.slug, `t/${t.number}/menu?key=${encodeURIComponent(t.device_key)}`);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-tablio-bg p-8 text-center text-tablio-ink">
      {config.logo_url ? (
        <img src={config.logo_url} alt={config.name} className="h-48 w-48 object-contain" />
      ) : (
        <h1 className="font-serif tracking-[-0.015em] text-4xl font-medium">{config.name}</h1>
      )}
      {config.settings.guest.tagline && (
        <p className="font-serif tracking-[-0.015em] text-2xl font-semibold text-[color:var(--color-primary)]">{config.settings.guest.tagline}</p>
      )}

      {tables.length > 0 && (
        <div className="flex flex-col items-center gap-4">
          <button
            onClick={() => navigate(menuPath(tables[0]))}
            className="flex h-16 items-center rounded-xl bg-[color:var(--color-accent)] px-10 text-xl font-semibold text-[color:var(--color-accent-ink)]"
          >
            Menyja · Tavolina {tables[0].number}
          </button>
          <p className="text-tablio-muted">ose zgjidh tavolinën:</p>
          <div className="flex max-w-md flex-wrap justify-center gap-2">
            {tables.map((t) => (
              <button key={t.number} onClick={() => navigate(menuPath(t))} className="h-12 w-12 rounded-xl bg-tablio-card text-lg font-semibold shadow-sm">
                {t.number}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-center gap-3">
        {[
          ["admin", "Paneli"],
          ["waiter", "Kamarieri"],
          ["kitchen", "Kuzhina"],
        ].map(([sub, label]) => (
          <Link
            key={sub}
            to={tenantPath(config.slug, sub)}
            className="flex h-14 items-center rounded-xl bg-[color:var(--color-primary)] px-6 text-lg font-semibold text-white"
          >
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}
