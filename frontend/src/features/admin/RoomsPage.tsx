/* Recepsioni (hotels only): who is in which room. Check a guest in with last name and check-out
 * time – what the guest then types after scanning the room's code – correct or extend the stay, and
 * check out, which settles the room's bill and signs the guest's phones out. */

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { ApiError, api } from "../../lib/api";
import { tenantPath, useSlug } from "../../lib/tenant";
import { useTenant } from "../../lib/tenantConfig";
import { toMs } from "../../lib/time";
import { clock, dayKey, zonedMs } from "../hotel/time";
import { Drawer } from "../staff/drawer";
import { Empty, ErrorState, Field, Skeleton, attempt, btn, errText, input, money, toast, useLiveReload, useLoad, useNow } from "../staff/kit";
import { Page } from "./AdminShell";

/** GET /hotel/rooms */
export interface ReceptionRoom {
  id: string;
  number: number;
  zone_id: string | null;
  zone_name: string;
  guest_last_name: string | null;
  checkout_at: string | null;
  overdue: boolean;
  total: number;
}

type Filter = "all" | "occupied" | "vacant" | "leaving";
const DAY = 86_400_000;
const CHECKOUT_TIME = "12:00";

const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export default function RoomsPage() {
  const slug = useSlug();
  const { config, settings } = useTenant();
  const hotel = settings.venue === "hotel";
  const zone = config?.time_zone;
  const now = useNow();
  const rooms = useLoad<ReceptionRoom[]>(hotel ? "/hotel/rooms" : null);
  useLiveReload(() => void rooms.reload());
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const all = useMemo(() => rooms.data ?? [], [rooms.data]);
  const leaving = (r: ReceptionRoom) => !!r.checkout_at && (r.overdue || dayKey(toMs(r.checkout_at), zone) === dayKey(now, zone));
  const is: Record<Filter, (r: ReceptionRoom) => boolean> = {
    all: () => true,
    occupied: (r) => !!r.guest_last_name,
    vacant: (r) => !r.guest_last_name,
    leaving,
  };
  const count = (f: Filter) => all.filter(is[f]).length;
  const words = plain(q.trim());
  const shown = all.filter((r) => is[filter](r) && (!words || String(r.number).startsWith(words) || plain(r.guest_last_name ?? "").includes(words)));
  const floors = [...new Set(shown.map((r) => r.zone_name))].map((name) => ({ name, rooms: shown.filter((r) => r.zone_name === name) }));
  const open = all.find((r) => r.id === openId);

  if (config && !hotel) return <Navigate to={tenantPath(slug, "manager")} replace />;

  const FILTERS: [Filter, string][] = [
    ["all", "Të gjitha"],
    ["occupied", "Të zëna"],
    ["vacant", "Të lira"],
    ["leaving", "Ikin sot"],
  ];
  return (
    <Page title="Recepsioni" sub="Mysafiri skanon kodin në dhomë dhe hyn me mbiemrin që shkruani këtu.">
      {!rooms.data ? (
        rooms.error ? <ErrorState text={rooms.error} onRetry={() => void rooms.reload()} /> : <Skeleton rows={5} />
      ) : all.length === 0 ? (
        <Empty title="Ende s'ka dhoma" body="Shtojini te “Tavolinat & QR”: çdo dhomë është një tavolinë me numrin e dhomës, çdo kat një zonë." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label="Shfaq dhomat" className="flex flex-wrap gap-2">
              {FILTERS.map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={`h-11 rounded-full border px-4 text-sm font-semibold transition-colors ${filter === f ? "border-tablio-ink bg-tablio-ink text-tablio-on" : "border-tablio-line bg-tablio-card hover:bg-tablio-chip/70"}`}
                >
                  {label} <span className="ml-1 tabular-nums opacity-70">{count(f)}</span>
                </button>
              ))}
            </div>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Numri ose mbiemri…" aria-label="Kërko dhomën" className={`${input} w-full sm:ml-auto sm:!w-64`} />
          </div>
          {floors.length === 0 && <Empty title="Asnjë dhomë nuk u gjet" />}
          {floors.map((f) => (
            <section key={f.name} aria-label={f.name || "Dhomat"}>
              {f.name && <h2 className="mb-2.5 mt-2 font-serif text-lg font-medium tracking-[-0.015em]">{f.name}</h2>}
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
                {f.rooms.map((r) => (
                  <li key={r.id}>
                    <RoomTile room={r} now={now} zone={zone} onOpen={() => setOpenId(r.id)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {open && (
        <Drawer label={`Dhoma ${open.number}`} onClose={() => setOpenId(null)} width="max-w-[460px]">
          <RoomPanel key={`${open.id} ${open.guest_last_name ? "stay" : "vacant"}`} room={open} zone={zone} onClose={() => setOpenId(null)} onChanged={rooms.reload} />
        </Drawer>
      )}
    </Page>
  );
}

/** "sot, 12:00", "nesër, 12:00", "17.12, 12:00" – in the hotel's time. */
function when(iso: string, now: number, zone?: string) {
  const key = dayKey(toMs(iso), zone);
  const [, month, day] = key.split("-").map(Number);
  const name = key === dayKey(now, zone) ? "sot" : key === dayKey(now + DAY, zone) ? "nesër" : `${day}.${month}`;
  return `${name}, ${clock(toMs(iso), zone)}`;
}

function RoomTile({ room: r, now, zone, onOpen }: { room: ReceptionRoom; now: number; zone?: string; onOpen: () => void }) {
  const taken = !!r.guest_last_name;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex h-full min-h-[128px] w-full flex-col rounded-[16px] border p-3.5 text-left transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgb(var(--t-shadow)/.08)] ${
        r.overdue ? "border-status-alert/50 bg-status-alert-tint" : taken ? "border-tablio-line/70 bg-tablio-card" : "border-dashed border-tablio-line-strong"
      }`}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="font-serif text-[24px] font-medium leading-none tabular-nums">{r.number}</span>
        {r.total > 0 && <span className="text-[13px] font-semibold tabular-nums">{money(r.total)}</span>}
      </span>
      <span className={`mt-auto w-full truncate pt-3 text-[15px] ${taken ? "font-semibold" : "text-tablio-muted"}`}>{r.guest_last_name ?? "E lirë"}</span>
      <span className={`text-[13px] tabular-nums ${r.overdue ? "font-semibold text-status-alert-deep" : "text-tablio-muted"}`}>
        {!taken || !r.checkout_at ? "Regjistro mysafirin" : r.overdue ? `Vonë: ${when(r.checkout_at, now, zone)}` : `Deri ${when(r.checkout_at, now, zone)}`}
      </span>
    </button>
  );
}

function RoomPanel({ room, zone, onClose, onChanged }: { room: ReceptionRoom; zone?: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const taken = !!room.guest_last_name;
  // Someone ordered for the empty room: its bill has to be closed before a new guest arrives
  const [openBill, setOpenBill] = useState(false);
  return (
    <div className="flex flex-col gap-6 p-5 md:p-6">
      <header className="pr-10">
        <h2 className="font-serif text-2xl font-medium tracking-[-0.02em]">Dhoma {room.number}</h2>
        <p className="mt-0.5 text-[15px] text-tablio-muted">{[room.zone_name, taken ? room.guest_last_name : "E lirë"].filter(Boolean).join(" · ")}</p>
      </header>
      {room.overdue && (
        <p role="alert" className="rounded-xl bg-status-alert-tint px-4 py-3 text-[15px] text-status-alert-deep">
          Ora e check-out ka kaluar, prandaj mysafiri nuk mund të porosisë. Zgjateni qëndrimin ose bëni check-out.
        </p>
      )}
      <StayForm room={room} zone={zone} onOpenBill={() => setOpenBill(true)} onSaved={() => void onChanged().then(onClose)} />
      {(taken || room.total > 0 || openBill) && <CheckOut room={room} onDone={() => void onChanged().then(taken ? onClose : () => setOpenBill(false))} />}
    </div>
  );
}

function StayForm({ room, zone, onOpenBill, onSaved }: { room: ReceptionRoom; zone?: string; onOpenBill: () => void; onSaved: () => void }) {
  const now = useNow();
  const taken = !!room.guest_last_name;
  const saved = room.checkout_at ? { date: dayKey(toMs(room.checkout_at), zone), time: clock(toMs(room.checkout_at), zone) } : null;
  const [name, setName] = useState(room.guest_last_name ?? "");
  const [date, setDate] = useState(() => saved?.date ?? dayKey(Date.now() + DAY, zone));
  const [time, setTime] = useState(saved?.time ?? CHECKOUT_TIME);
  const [busy, setBusy] = useState(false);

  const newTime = !saved || date !== saved.date || time !== saved.time;
  const newName = name.trim() !== (room.guest_last_name ?? "");
  const until = date && time ? zonedMs(date, time, zone) : NaN;
  const past = newTime && until <= now;
  const ok = /\p{L}/u.test(name) && !Number.isNaN(until) && !past && (newTime || newName);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    const checkout_at = new Date(until).toISOString();
    try {
      if (taken) await api.patch(`/hotel/rooms/${room.id}/stay`, { ...(newName ? { last_name: name.trim() } : {}), ...(newTime ? { checkout_at } : {}) });
      else await api.post(`/hotel/rooms/${room.id}/check-in`, { last_name: name.trim(), checkout_at });
      toast(taken ? "Qëndrimi u ruajt" : `${name.trim()} u regjistrua në dhomën ${room.number}`);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.detail === "room_has_open_bill") onOpenBill();
      toast(errText(err), "error");
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => void submit(e)} aria-label={taken ? "Qëndrimi" : "Check-in"} className="flex flex-col gap-4">
      <Field label="Mbiemri" hint="Si në rezervim. Mysafiri e shkruan po këtë në telefon.">
        <input value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} className={input} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Data e check-out">
          <input type="date" value={date} min={dayKey(now, zone)} onChange={(e) => setDate(e.target.value)} className={`${input} tabular-nums`} />
        </Field>
        <Field label="Ora">
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${input} tabular-nums`} />
        </Field>
      </div>
      {past && (
        <p role="alert" className="text-sm font-semibold text-status-alert">
          Kjo orë ka kaluar. Zgjidhni një më të vonshme.
        </p>
      )}
      <button type="submit" disabled={!ok || busy} className={`${btn.primary} h-12`}>
        {busy ? "Po ruhet…" : taken ? "Ruaj ndryshimet" : "Regjistro mysafirin"}
      </button>
    </form>
  );
}

const PAYMENTS: [string, string][] = [
  ["card", "Me kartë"],
  ["cash", "Kesh"],
  ["", "Në faturën e hotelit"],
];

function CheckOut({ room, onDone }: { room: ReceptionRoom; onDone: () => void }) {
  const [method, setMethod] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const taken = !!room.guest_last_name;
  const owes = room.total > 0;
  // A new order came in meanwhile: the amount agreed to is no longer the amount due
  useEffect(() => setSure(false), [room.total]);

  const close = async () => {
    setBusy(true);
    if (await attempt(() => api.post(`/waiter/tables/${room.id}/close`, { payment_method: owes ? method : "" }), taken ? `Dhoma ${room.number} u lirua` : "Llogaria u mbyll")) onDone();
    else setSure(false);
    setBusy(false);
  };
  return (
    <section aria-label="Check-out" className="flex flex-col gap-4 border-t border-tablio-line pt-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-serif text-lg font-medium tracking-[-0.015em]">{taken ? "Check-out" : "Llogaria e hapur"}</h3>
        <span className="text-[17px] font-semibold tabular-nums">{money(room.total)}</span>
      </div>
      <p className="text-sm text-tablio-muted">Vetëm porositë në llogari të dhomës; ato që paguhen në derë nuk llogariten këtu.</p>
      {owes && (
        <div role="radiogroup" aria-label="Si paguhet" className="flex flex-wrap gap-2">
          {PAYMENTS.map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={method === m}
              onClick={() => setMethod(m)}
              className={`h-11 rounded-lg border px-4 text-[15px] font-semibold transition-colors ${method === m ? "border-tablio-ink bg-tablio-ink text-tablio-on" : "border-tablio-line hover:bg-tablio-chip/70"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {sure ? (
        <div role="alertdialog" aria-label="Konfirmo" className="rounded-xl bg-tablio-chip/70 p-4">
          <p className="text-[15px]">{taken ? `${room.guest_last_name} del nga dhoma ${room.number}. Nga telefoni i mysafirit nuk mund të porositet më.` : `Llogaria e dhomës ${room.number} mbyllet.`}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void close()} className={`${btn.dark} h-11 flex-1`}>
              {busy ? "Po mbyllet…" : "Po, mbylle"}
            </button>
            <button type="button" disabled={busy} onClick={() => setSure(false)} className={`${btn.outline} h-11`}>
              Jo
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={owes && method === null} onClick={() => setSure(true)} className={`${btn.outline} h-12`}>
          {taken ? "Bëj check-out" : "Mbyll llogarinë"}
        </button>
      )}
    </section>
  );
}
