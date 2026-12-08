/* Staff management pieces used by the admin panel (Phase 5): Stafi (add / edit / remove),
 * Tavolinat (table → waiter, pause) and Vlerësimet (reviews). The day's numbers moved to Salla live. */

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../../lib/api";
import { toDate } from "../../lib/time";
import { currentRole, currentUserId } from "../staff/StaffShell";
import type { ManagerTable, ReviewsOverview, StaffMember, StaffRole } from "./types";

export const ROLE_LABEL: Record<StaffRole, string> = {
  owner: "Pronar",
  manager: "Menaxher",
  waiter: "Kamarier",
  kitchen: "Kuzhinë",
};

/** Roles the signed-in person may give: owners any, managers waiters and kitchen only (enforced by the API). */
export function assignableRoles(): StaffRole[] {
  return currentRole() === "owner" ? ["owner", "manager", "waiter", "kitchen"] : ["waiter", "kitchen"];
}

const TABLE_ROLES: StaffRole[] = ["waiter", "manager", "owner"];

export const eur = (n: number) => `€${n.toFixed(2)}`;
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Diçka shkoi keq");

/* ------------------------------------------------------------------ shared bits */

function useLoad<T>(path: string, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(
    () =>
      api.get<T>(path).then(
        (d) => {
          setData(d);
          setError(null);
        },
        (e) => setError(errMsg(e)),
      ),
    [path],
  );
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, ...deps]);
  return { data, error, setError, reload };
}

export function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-w-0 animate-enter flex-col gap-3 rounded-[18px] border border-tablio-line/70 bg-tablio-card p-4 shadow-[0_1px_2px_rgb(var(--t-shadow)/.04)] md:p-5 ${className}`}>
      {title && (
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-serif tracking-[-0.015em] text-xl font-medium">{title}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null;
  return <p role="alert" className="rounded-xl bg-status-alert-tint px-4 py-3 text-sm font-semibold text-status-alert">{text}</p>;
}

function Stat({ label, value, sub, hero = false }: { label: string; value: string; sub?: string; hero?: boolean }) {
  return (
    <div className={`flex flex-col gap-1 rounded-[18px] p-4 ${hero ? "bg-guest-ink text-tablio-on" : "border border-guest-line bg-tablio-card"}`}>
      <span className={`text-sm font-semibold ${hero ? "text-tablio-on/70" : "text-guest-muted"}`}>{label}</span>
      <span className={`font-serif tracking-[-0.015em] font-medium tabular-nums ${hero ? "text-[36px] leading-none md:text-[44px]" : "text-[24px] leading-tight md:text-[28px]"}`}>{value}</span>
      {sub && <span className={`text-sm ${hero ? "text-tablio-on/80" : "text-guest-muted"}`}>{sub}</span>}
    </div>
  );
}

export const inputCls = "h-12 rounded-xl border border-guest-line bg-guest-bg px-3 text-base outline-none focus:border-status-ready";

export function Staff({ tick }: { tick: number }) {
  const { data: staff, error, setError, reload } = useLoad<StaffMember[]>("/manager/staff", [tick]);
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [inviting, setInviting] = useState(false);
  const me = currentUserId();

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const list = (staff ?? []).filter((m) => showInactive || m.active);
  const inactiveCount = (staff ?? []).filter((m) => !m.active).length;

  return (
    <div className="flex flex-col gap-4">
      <ErrorNote text={error} />
      <Card
        title={`Ekipi (${list.length})`}
        aside={
          <div className="flex flex-wrap items-center gap-3">
            {inactiveCount > 0 && (
              <label className="flex items-center gap-2 text-sm font-semibold text-guest-muted">
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-5 w-5" />
                Shfaq të hequrit ({inactiveCount})
              </label>
            )}
            <button onClick={() => setInviting(true)} className="inline-flex h-10 items-center gap-2 rounded-lg bg-tablio-olive px-4 font-semibold text-tablio-olive-ink hover:brightness-110">
              <span aria-hidden="true">+</span> Fto
            </button>
          </div>
        }
      >
        <div className="flex flex-col">
          {list.map((m) => (
            <div key={m.id} className={`flex flex-wrap items-center gap-3 border-t border-guest-line py-3 first:border-t-0 ${m.active ? "" : "opacity-60"}`}>
              <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-status-ready-tint font-serif tracking-[-0.015em] text-lg font-medium text-status-ready-deep">
                {(m.full_name || m.email)[0]?.toUpperCase()}
              </span>
              <span className="flex min-w-[180px] flex-1 flex-col">
                <span className="font-semibold">
                  {m.full_name || m.email.split("@")[0]} {m.id === me && <span className="text-sm font-semibold text-guest-muted">(ju)</span>}
                </span>
                <span className="text-sm text-guest-muted">{m.email}</span>
              </span>
              <span className="rounded-full bg-guest-chip px-3 py-1 text-sm font-semibold">{ROLE_LABEL[m.role] ?? m.role}</span>
              <span className="text-sm text-guest-muted sm:w-40">
                {m.role === "kitchen" ? "" : m.table_numbers.length ? `Tavolinat ${m.table_numbers.join(", ")}` : "Pa tavolina"}
              </span>
              {!assignableRoles().includes(m.role) && m.id !== me ? null : m.active ? (
                <>
                  <button onClick={() => setEditing(m)} className="h-11 rounded-xl bg-guest-chip px-4 font-semibold">
                    Ndrysho
                  </button>
                  {m.id !== me && (
                    <button
                      onClick={() => {
                        if (window.confirm(`Ta heq ${m.full_name || m.email}? Nuk do të mund të hyjë më; tavolinat e tij/saj lirohen.`))
                          void act(() => api.del(`/manager/staff/${m.id}`));
                      }}
                      className="h-11 rounded-xl bg-status-alert-tint px-4 font-semibold text-status-alert"
                    >
                      Hiq
                    </button>
                  )}
                </>
              ) : (
                <button onClick={() => act(() => api.patch(`/manager/staff/${m.id}`, { active: true }))} className="h-11 rounded-xl bg-status-ready-tint px-4 font-semibold text-status-ready-deep">
                  Rikthe
                </button>
              )}
            </div>
          ))}
        </div>
      </Card>
      {inviting && (
        <InviteStaff
          onClose={() => setInviting(false)}
          onCreated={() => void reload()}
        />
      )}
      {editing && (
        <EditStaff
          member={editing}
          isMe={editing.id === me}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            await act(() => api.patch(`/manager/staff/${editing.id}`, body));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** "Fto": name, email and role; the account exists at once and the server's one-time password is
 * shown here, once, to copy and hand over. No email is sent. */
export function InviteStaff({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ full_name: "", email: "", role: "waiter" as StaffRole });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<StaffMember | null>(null);
  const [copied, setCopied] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const m = await api.post<StaffMember>("/manager/staff", { ...form, email: form.email.trim(), full_name: form.full_name.trim() });
      setCreated(m);
      onCreated();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!created?.temporary_password) return;
    try {
      await navigator.clipboard.writeText(`${created.email}\n${created.temporary_password}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-label="Fto në ekip" onClick={(e) => e.stopPropagation()} className="w-full animate-sheet-up rounded-t-3xl bg-tablio-card p-6 shadow-lift sm:max-w-md sm:rounded-[20px]">
        {!created ? (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div>
              <h2 className="font-serif text-2xl font-medium tracking-[-0.02em]">Fto në ekip</h2>
              <p className="mt-1 text-sm text-guest-muted">Llogaria krijohet menjëherë. Do të shihni një fjalëkalim të përkohshëm për ta dhënë.</p>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="label-caps text-guest-faint">Emri</span>
              <input required autoFocus value={form.full_name} onChange={set("full_name")} className={inputCls} aria-label="Emri" />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="label-caps text-guest-faint">Email</span>
              <input required type="email" value={form.email} onChange={set("email")} className={inputCls} aria-label="Email" />
            </label>
            <fieldset className="flex flex-col gap-1.5">
              <legend className="label-caps mb-1.5 text-guest-faint">Roli</legend>
              <div className="flex flex-wrap gap-2">
                {assignableRoles().map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={form.role === r}
                    onClick={() => setForm({ ...form, role: r })}
                    className={`h-10 rounded-full px-4 text-sm font-semibold transition-colors ${form.role === r ? "bg-guest-ink text-tablio-card" : "bg-guest-chip text-guest-muted hover:text-guest-ink"}`}
                  >
                    {ROLE_LABEL[r]}
                  </button>
                ))}
              </div>
            </fieldset>
            <ErrorNote text={error} />
            <div className="mt-1 flex gap-2">
              <button type="button" onClick={onClose} className="h-12 flex-1 rounded-lg border border-guest-line font-semibold">
                Anulo
              </button>
              <button type="submit" disabled={busy} className="h-12 flex-[2] rounded-lg bg-tablio-olive font-semibold text-tablio-olive-ink disabled:opacity-50">
                {busy ? "Duke krijuar…" : "Krijo llogarinë"}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-4" data-testid="invite-done">
            <div>
              <h2 className="font-serif text-2xl font-medium tracking-[-0.02em]">{created.full_name} u shtua</h2>
              <p className="mt-1 text-sm text-guest-muted">Jepjani këto të dhëna. Fjalëkalimi shfaqet vetëm tani – mund ta ndryshoni më vonë te “Ndrysho”.</p>
            </div>
            <dl className="flex flex-col gap-3 rounded-xl bg-guest-bg p-4">
              <div>
                <dt className="label-caps text-guest-faint">Email</dt>
                <dd className="font-semibold">{created.email}</dd>
              </div>
              <div>
                <dt className="label-caps text-guest-faint">Fjalëkalimi i përkohshëm</dt>
                <dd className="font-mono text-xl font-semibold tracking-wide" data-testid="one-time-password">
                  {created.temporary_password}
                </dd>
              </div>
            </dl>
            <div className="flex gap-2">
              <button onClick={() => void copy()} className="h-12 flex-1 rounded-lg border border-guest-line font-semibold">
                {copied ? "U kopjua ✓" : "Kopjo"}
              </button>
              <button onClick={onClose} className="h-12 flex-1 rounded-lg bg-tablio-olive font-semibold text-tablio-olive-ink">
                Gati
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function EditStaff({
  member,
  isMe,
  onClose,
  onSave,
}: {
  member: StaffMember;
  isMe: boolean;
  onClose: () => void;
  onSave: (body: Record<string, string>) => Promise<void>;
}) {
  const [name, setName] = useState(member.full_name);
  const [role, setRole] = useState<StaffRole>(member.role);
  const [password, setPassword] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: Record<string, string> = {};
    if (name.trim() && name.trim() !== member.full_name) body.full_name = name.trim();
    if (role !== member.role) body.role = role;
    if (password) body.password = password;
    void onSave(body);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(24,58,61,.35)] p-4" onClick={onClose}>
      <form
        role="dialog"
        aria-label={`Ndrysho ${member.full_name}`}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-md flex-col gap-4 rounded-[24px] bg-tablio-card p-6 shadow-2xl"
      >
        <h2 className="font-serif tracking-[-0.015em] text-2xl font-medium">Ndrysho: {member.full_name || member.email}</h2>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Emri
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Roli
          <select value={role} disabled={isMe} onChange={(e) => setRole(e.target.value as StaffRole)} className={inputCls}>
            {[...new Set([member.role, ...assignableRoles()])].map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Fjalëkalim i ri (bosh = pa ndryshim)
          <input type="text" minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-12 rounded-xl bg-guest-chip px-5 font-semibold">
            Anulo
          </button>
          <button type="submit" className="h-12 rounded-xl bg-status-preparing px-6 font-semibold text-guest-ink">
            Ruaj
          </button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ Tavolinat */

export function Tables({ tick }: { tick: number }) {
  const { data: tables, error, setError, reload } = useLoad<ManagerTable[]>("/manager/tables", [tick]);
  const { data: staff } = useLoad<StaffMember[]>("/manager/staff", [tick]);
  const [bulkWaiter, setBulkWaiter] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const waiters = (staff ?? []).filter((m) => m.active && TABLE_ROLES.includes(m.role));

  const assign = async (tableIds: string[], waiterId: string | null) => {
    setError(null);
    try {
      await Promise.all(tableIds.map((id) => api.put(`/manager/tables/${id}/waiter`, { waiter_id: waiterId })));
      setPicked(new Set());
      await reload();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const pause = async (t: ManagerTable) => {
    setError(null);
    try {
      await api.put(`/manager/tables/${t.id}/pause`, { paused: !t.ordering_paused });
      await reload();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-serif tracking-[-0.015em] text-xl font-medium">Tavolinat & kamarierët</h2>
      <ErrorNote text={error} />

      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold">
            {picked.size > 0 ? `${picked.size} tavolina të zgjedhura →` : "Zgjidh disa tavolina (✓) për t'i caktuar njëherësh →"}
          </span>
          <select value={bulkWaiter} onChange={(e) => setBulkWaiter(e.target.value)} aria-label="Kamarieri" className={inputCls}>
            <option value="">Pa kamarier</option>
            {waiters.map((w) => (
              <option key={w.id} value={w.id}>
                {w.full_name || w.email}
              </option>
            ))}
          </select>
          <button
            disabled={picked.size === 0}
            onClick={() => assign([...picked], bulkWaiter || null)}
            className="h-12 rounded-xl bg-status-preparing px-5 font-semibold text-guest-ink disabled:opacity-40"
          >
            Cakto
          </button>
          {picked.size > 0 && (
            <button onClick={() => setPicked(new Set())} className="h-12 rounded-xl bg-guest-chip px-4 font-semibold">
              Pastro zgjedhjen
            </button>
          )}
        </div>
        {waiters.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1 text-sm">
            {waiters.map((w) => {
              const n = (tables ?? []).filter((t) => t.assigned_waiter_id === w.id).map((t) => t.number);
              return (
                <span key={w.id} className="rounded-full bg-guest-bg px-3 py-1.5">
                  <b>{w.full_name || w.email}</b>: {n.length ? n.join(", ") : "–"}
                </span>
              );
            })}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
        {(tables ?? []).map((t) => (
          <div
            key={t.id}
            className={`flex flex-col gap-2.5 rounded-[18px] border-2 bg-tablio-card p-4 ${picked.has(t.id) ? "border-status-preparing" : "border-guest-line"}`}
          >
            <div className="flex items-center justify-between">
              <span className="font-serif tracking-[-0.015em] text-[28px] font-medium leading-none">{t.number}</span>
              <label className="flex items-center gap-1.5 text-sm text-guest-muted">
                <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} className="h-5 w-5" aria-label={`Zgjidh tavolinën ${t.number}`} />
              </label>
            </div>
            <span className="text-sm text-guest-muted">
              {t.seats} vende · {t.occupied || t.open_orders ? <b className="text-status-alert">e zënë</b> : "e lirë"}
              {t.open_orders > 0 && ` · ${t.open_orders} porosi (${eur(t.pending_total)})`}
            </span>
            <button
              onClick={() => pause(t)}
              aria-pressed={t.ordering_paused}
              className={`h-10 rounded-xl text-sm font-semibold ${t.ordering_paused ? "bg-status-alert-tint text-status-alert" : "bg-guest-bg text-guest-muted"}`}
            >
              {t.ordering_paused ? "Porositë të ndalura · Rihap" : "Ndal porositë"}
            </button>
            <select
              value={t.assigned_waiter_id ?? ""}
              onChange={(e) => assign([t.id], e.target.value || null)}
              aria-label={`Kamarieri i tavolinës ${t.number}`}
              className={`${inputCls} ${t.assigned_waiter_id ? "" : "text-guest-muted"}`}
            >
              <option value="">Pa kamarier</option>
              {waiters.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.full_name || w.email}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Vlerësimet */

const Stars = ({ n }: { n: number }) => (
  <span aria-label={`${n} nga 5 yje`} className="tracking-tight text-status-preparing">
    {"★".repeat(n)}
    <span className="text-guest-line">{"★".repeat(5 - n)}</span>
  </span>
);

export function Reviews() {
  const [days, setDays] = useState(30);
  const [onlyLow, setOnlyLow] = useState(false);
  const { data: r, error } = useLoad<ReviewsOverview>(`/manager/reviews?days=${days}`, []);
  const maxDist = Math.max(1, ...(r?.distribution ?? []));
  const list = (r?.reviews ?? []).filter((x) => !onlyLow || x.rating <= 3);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-serif tracking-[-0.015em] text-xl font-medium">Vlerësimet e mysafirëve</h2>
        <div className="flex gap-1 rounded-xl bg-guest-chip p-1">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`h-10 rounded-lg px-3 text-sm font-semibold ${days === d ? "bg-tablio-card" : "text-guest-muted"}`}
            >
              {d} ditë
            </button>
          ))}
        </div>
      </div>
      <ErrorNote text={error} />
      {r && (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-[260px_1fr_1fr]">
            <Stat hero label="Mesatarja" value={r.average != null ? `${r.average.toFixed(1)} ★` : "–"} sub={`${r.count} vlerësime`} />
            <Card title="Shpërndarja">
              <div className="flex flex-col gap-1.5">
                {[5, 4, 3, 2, 1].map((star) => {
                  const n = r.distribution[star - 1];
                  return (
                    <div key={star} className="flex items-center gap-2 text-sm" title={`${star} yje: ${n}`}>
                      <span className="w-8 font-semibold">{star}★</span>
                      <span className="h-3 flex-1 rounded-full bg-guest-bg">
                        <span className="block h-3 rounded-full bg-guest-ink" style={{ width: `${(n / maxDist) * 100}%` }} />
                      </span>
                      <span className="w-8 text-right tabular-nums text-guest-muted">{n}</span>
                    </div>
                  );
                })}
              </div>
            </Card>
            <Card title="Çfarë përmendin">
              {r.top_tags.length === 0 ? (
                <p className="text-guest-muted">Asnjë etiketë ende.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {r.top_tags.map((t) => (
                    <span key={t.tag} className="rounded-full bg-status-ready-tint px-3 py-1.5 text-sm font-semibold text-guest-ink">
                      {t.tag} <span className="text-guest-muted">· {t.count}</span>
                    </span>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <Card
            title="Komentet"
            aside={
              <label className="flex items-center gap-2 text-sm font-semibold text-guest-muted">
                <input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} className="h-5 w-5" />
                Vetëm 3★ e poshtë
              </label>
            }
          >
            {list.length === 0 ? (
              <p className="text-guest-muted">S'ka vlerësime për këtë periudhë.</p>
            ) : (
              <ul className="flex flex-col">
                {list.map((x) => (
                  <li key={x.id} className="flex flex-col gap-1 border-t border-guest-line py-3 first:border-t-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <Stars n={x.rating} />
                      <span className="text-sm font-semibold">Tavolina {x.table_number ?? "?"}</span>
                      <span className="text-sm text-guest-muted">
                        {toDate(x.created_at).toLocaleString("sq-AL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
                      </span>
                      {x.tags.map((t) => (
                        <span key={t} className="rounded-full bg-guest-bg px-2.5 py-0.5 text-xs font-semibold">
                          {t}
                        </span>
                      ))}
                    </div>
                    {x.comment && <p className="text-guest-ink">“{x.comment}”</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
