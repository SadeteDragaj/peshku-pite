/* Zustand store for a hotel guest's phone: the room, the stay it is signed in to, menu, cart, orders
 * and requests.
 *
 * The QR code in the room carries the room's key. The guest confirms their last name once and the
 * server answers with a stay token; both are kept on the phone and sent with every call. The token
 * stops working by itself at check-out – any call then answers 401 "stay_required", and endStay()
 * forgets everything about that stay. */

import { create } from "zustand";
import { ApiError, api, request } from "../../lib/api";
import type { ConnState } from "../../lib/realtime";
import { createOutbox, newIdempotencyKey, type Outbox, type OutboxEntry } from "../tablet/outbox";
import { cartCount } from "../tablet/pricing";
import type { CartLine, Category, RequestKind, ServiceRequest } from "../tablet/types";
import { LANGS } from "./i18n";
import type { HotelLang, HotelOrder, HotelPayment, HotelTab, Room, Stay } from "./types";

/** loading → verify (last name needed) → ready. badKey: the link opens no room. */
export type Phase = "loading" | "verify" | "ready" | "badKey" | "offline" | "unavailable";
export type VerifyError = "wrong" | "locked" | "offline";
export type SendResult = { queued: false; order: HotelOrder } | { queued: true };
/** A chosen dish before it has a place in the cart. */
export type LineDraft = Omit<CartLine, "uid">;

// Same name as the table tablets': one link, one key, whichever app opens it
const keyStorage = (slug: string, room: number) => `tablio.tableKey.${slug}.${room}`;
const stayStorage = (slug: string, room: number) => `tablio.stay.${slug}.${room}`;
const langStorage = (slug: string) => `tablio.hotelLang.${slug}`;
/** One queue per stay: an unsent order can never reach the room's next guest. */
const outboxStorage = (slug: string, room: number, token: string) => `tablio.outbox.${slug}.${room}.${token.slice(0, 16)}`;
const SEND_TIMEOUT_MS = 10_000;
const RETRY_MS = 3000;
export const MAX_GUESTS = 8;

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* private mode – it then lives only in memory */
    }
  },
};

interface SavedStay {
  token: string;
  ageOk: boolean;
}

function savedStay(slug: string, room: number): SavedStay | null {
  try {
    const saved = JSON.parse(store.get(stayStorage(slug, room)) ?? "null");
    return typeof saved?.token === "string" ? { token: saved.token, ageOk: !!saved.ageOk } : null;
  } catch {
    return null;
  }
}

const isUnavailable = (e: unknown) =>
  e instanceof ApiError && ((e.status === 403 && e.detail === "tenant_inactive") || e.detail === "tenant_not_found");
const isStayOver = (e: unknown) => e instanceof ApiError && e.status === 401 && e.detail === "stay_required";

let uidCounter = 0;
const nextUid = () => `h${Date.now().toString(36)}${(uidCounter++).toString(36)}`;

/** What belongs to one stay and must not outlive it. */
const FRESH = {
  stay: null as Stay | null,
  room: null as Room | null,
  menu: null as Category[] | null,
  cart: [] as CartLine[],
  guests: 1,
  deliverAt: null as number | null,
  payment: "room" as HotelPayment,
  tab: null as HotelTab | null,
  requests: [] as ServiceRequest[],
  ageOk: false,
  outbox: [] as OutboxEntry<CartLine>[],
  rejected: false,
};

interface HotelState {
  slug: string;
  number: number;
  key: string | null;
  phase: Phase;
  /** This phone was signed in and the stay is over (the welcome screen says so). */
  ended: boolean;
  stay: Stay | null;
  room: Room | null;
  lang: HotelLang;
  menu: Category[] | null;
  cart: CartLine[];
  guests: number;
  /** Chosen delivery time (epoch ms); null = as soon as possible. */
  deliverAt: number | null;
  payment: HotelPayment;
  tab: HotelTab | null;
  requests: ServiceRequest[];
  ageOk: boolean;
  toast: string | null;
  conn: ConnState;
  /** Orders saved on the phone, not yet confirmed by the server. */
  outbox: OutboxEntry<CartLine>[];
  /** A queued order the server later refused (its lines are back in the cart). */
  rejected: boolean;

  init: (slug: string, number: number, keyFromUrl: string | null) => Promise<void>;
  /** The last name the guest typed; null = signed in. */
  verify: (lastName: string) => Promise<VerifyError | null>;
  signOut: () => void;
  setLang: (lang: HotelLang) => void;
  showToast: (text: string) => void;

  refreshStay: () => Promise<void>;
  refreshRoom: () => Promise<void>;
  loadMenu: () => Promise<void>;
  refreshTab: () => Promise<void>;
  refreshRequests: () => Promise<void>;
  refreshAll: () => Promise<void>;

  confirmAge: () => void;
  addLine: (line: LineDraft) => void;
  replaceLine: (uid: string, line: LineDraft) => void;
  setQty: (uid: string, qty: number) => void;
  setGuests: (n: number) => void;
  setDeliverAt: (ms: number | null) => void;
  setPayment: (payment: HotelPayment) => void;
  /** Queue the cart as an order and try to send it now. Throws if the server refuses it. */
  sendOrder: () => Promise<SendResult>;
  retryQueued: () => void;
  setConn: (conn: ConnState) => void;
  dismissRejected: () => void;

  askFor: (kind: RequestKind) => Promise<void>;
  cancelRequest: (kind: RequestKind) => Promise<void>;
}

let outbox: Outbox<HotelOrder, CartLine> | null = null;
let retryTimer: number | undefined;

export const useHotel = create<HotelState>((set, get) => {
  const headers = () => ({ "X-Table-Key": get().key ?? "", "X-Stay-Token": get().stay?.stay_token ?? "" });
  const guest = () => `/guest/${encodeURIComponent(get().slug)}`;
  const base = () => `${guest()}/tables/${get().number}`;

  function dropOutbox() {
    outbox?.dispose();
    outbox = null;
  }

  function setUpOutbox(token: string) {
    dropOutbox();
    outbox = createOutbox<HotelOrder, CartLine>({
      storageKey: outboxStorage(get().slug, get().number, token),
      send: async (entry) => {
        const abort = new AbortController();
        const timer = window.setTimeout(() => abort.abort(), SEND_TIMEOUT_MS);
        try {
          return await request<HotelOrder>(`${base()}/orders`, {
            method: "POST",
            body: JSON.stringify(entry.body),
            headers: { ...headers(), "Idempotency-Key": entry.key },
            signal: abort.signal,
          });
        } catch (e) {
          if (isStayOver(e) && get().stay?.stay_token === token) endStay();
          throw e;
        } finally {
          window.clearTimeout(timer);
        }
      },
      onChange: (entries) => {
        if (get().stay?.stay_token === token) set({ outbox: entries });
      },
      onSent: (_entry, order) => {
        const tab = get().tab;
        // On the tracking screen at once, before the tab is read again
        if (tab && !tab.orders.some((o) => o.id === order.id)) set({ tab: { ...tab, orders: [...tab.orders, order] } });
        void get().refreshTab();
      },
      onRejected: (entry, _error, immediate) => {
        if (immediate) return; // sendOrder reports it on the order screen
        set({ cart: [...get().cart, ...entry.lines], rejected: true });
        void get().loadMenu();
      },
    });
    set({ outbox: outbox.list() });
  }

  /** The stay is over (or the guest signed out): forget it, unsent orders included. */
  function endStay(ended = true) {
    const { slug, number, stay } = get();
    dropOutbox();
    if (stay) store.set(outboxStorage(slug, number, stay.stay_token), null);
    store.set(stayStorage(slug, number), null);
    set({ ...FRESH, phase: "verify", ended, toast: null });
  }

  async function enter(stay: Stay, ageOk: boolean) {
    const { slug, number } = get();
    store.set(stayStorage(slug, number), JSON.stringify({ token: stay.stay_token, ageOk } satisfies SavedStay));
    set({ stay, ageOk, phase: "ready", ended: false });
    setUpOutbox(stay.stay_token);
    await get().refreshAll();
    get().retryQueued(); // orders left from before a reload
  }

  /** Run a call for this stay; switches the screen when the stay is over, the link is bad or the network is gone. */
  async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
    const token = get().stay?.stay_token;
    try {
      const result = await fn();
      if (get().stay?.stay_token !== token) return undefined; // signed out meanwhile
      if (get().phase === "offline") set({ phase: "ready" });
      return result;
    } catch (e) {
      if (get().stay?.stay_token !== token) return undefined;
      if (isUnavailable(e)) set({ phase: "unavailable" });
      else if (isStayOver(e)) endStay();
      else if (e instanceof ApiError && e.status === 401) set({ phase: "badKey" });
      else if (!(e instanceof ApiError)) set({ phase: "offline" });
      return undefined;
    }
  }

  /** Waiters see the room as "ordering" while something is in the basket. Best effort. */
  function report() {
    if (get().stay) void api.post(`${base()}/activity`, { basket: Math.min(cartCount(get().cart), 500) }, headers()).catch(() => {});
  }

  return {
    slug: "",
    number: 0,
    key: null,
    phase: "loading",
    ended: false,
    lang: "en",
    toast: null,
    conn: "connecting",
    ...FRESH,

    init: async (slug, number, keyFromUrl) => {
      window.clearTimeout(retryTimer);
      const key = keyFromUrl ?? store.get(keyStorage(slug, number));
      if (keyFromUrl) store.set(keyStorage(slug, number), keyFromUrl);
      dropOutbox();
      const lang = store.get(langStorage(slug)) as HotelLang | null;
      set({ ...FRESH, slug, number, key, phase: key ? "loading" : "badKey", ended: false, lang: lang && LANGS.includes(lang) ? lang : "en" });
      if (!key) return;

      const saved = savedStay(slug, number);
      if (!saved) return set({ phase: "verify" });
      const current = () => get().slug === slug && get().number === number && !get().stay;
      try {
        const stay = await api.get<Stay>(`${base()}/stay`, { "X-Table-Key": key, "X-Stay-Token": saved.token });
        if (current()) await enter(stay, saved.ageOk);
      } catch (e) {
        if (!current()) return;
        if (isUnavailable(e)) set({ phase: "unavailable" });
        else if (isStayOver(e)) endStay();
        else if (e instanceof ApiError && e.status === 401) set({ phase: "badKey" });
        else {
          set({ phase: "offline" });
          retryTimer = window.setTimeout(() => current() && void get().init(slug, number, null), RETRY_MS);
        }
      }
    },

    verify: async (lastName) => {
      try {
        // No token refresh + retry on a 401: a wrong name would count as two
        const stay = await request<Stay>(
          `${base()}/verify`,
          { method: "POST", body: JSON.stringify({ last_name: lastName.trim() }), headers: { "X-Table-Key": get().key ?? "" } },
          false,
        );
        await enter(stay, false);
        return null;
      } catch (e) {
        if (isUnavailable(e)) set({ phase: "unavailable" });
        else if (!(e instanceof ApiError)) return "offline";
        else if (e.status === 429) return "locked";
        else if (e.status === 401 && e.detail !== "stay_not_found") set({ phase: "badKey" });
        else return e.status >= 500 ? "offline" : "wrong";
        return null;
      }
    },
    signOut: () => endStay(false),

    setLang: (lang) => {
      store.set(langStorage(get().slug), lang);
      set({ lang });
    },
    showToast: (text) => {
      set({ toast: text });
      window.setTimeout(() => get().toast === text && set({ toast: null }), 2200);
    },

    refreshStay: async () => {
      // Reception may have moved the check-out
      const stay = await guarded(() => api.get<Stay>(`${base()}/stay`, headers()));
      if (stay) set({ stay });
    },
    refreshRoom: async () => {
      const room = await guarded(() => api.get<Room>(base(), headers()));
      if (room) set({ room });
    },
    loadMenu: async () => {
      const menu = await guarded(() => api.get<Category[]>(`${guest()}/menu`));
      if (!menu) return;
      // The cart follows the menu: new prices, and dishes that are gone can't be ordered
      const fresh = new Map(menu.flatMap((c) => c.items).map((i) => [i.id, i]));
      set({ menu, cart: get().cart.map((l) => ({ ...l, item: fresh.get(l.item.id) ?? { ...l.item, available: false } })) });
    },
    refreshTab: async () => {
      const tab = await guarded(() => api.get<HotelTab>(`${base()}/tab`, headers()));
      if (tab) set({ tab });
    },
    refreshRequests: async () => {
      const requests = await guarded(() => api.get<ServiceRequest[]>(`${base()}/requests`, headers()));
      if (requests) set({ requests });
    },
    refreshAll: async () => {
      const s = get();
      await Promise.all([s.refreshRoom(), s.loadMenu(), s.refreshTab(), s.refreshRequests()]);
    },

    confirmAge: () => {
      const { slug, number, stay } = get();
      if (stay) store.set(stayStorage(slug, number), JSON.stringify({ token: stay.stay_token, ageOk: true } satisfies SavedStay));
      set({ ageOk: true });
    },

    addLine: (line) => {
      const same = get().cart.find(
        (l) =>
          l.item.id === line.item.id &&
          l.size === line.size &&
          l.note === line.note &&
          l.addonIds.join() === line.addonIds.join() &&
          (l.optionIds ?? []).join() === (line.optionIds ?? []).join(),
      );
      if (same) get().setQty(same.uid, same.qty + line.qty);
      else set({ cart: [...get().cart, { ...line, uid: nextUid() }] });
      report();
    },
    replaceLine: (uid, line) => set({ cart: get().cart.map((l) => (l.uid === uid ? { ...line, uid } : l)) }),
    setQty: (uid, qty) => {
      set({
        cart: qty <= 0 ? get().cart.filter((l) => l.uid !== uid) : get().cart.map((l) => (l.uid === uid ? { ...l, qty: Math.min(qty, 50) } : l)),
      });
      if (!get().cart.length) report();
    },
    setGuests: (n) => set({ guests: Math.max(1, Math.min(MAX_GUESTS, n)) }),
    setDeliverAt: (deliverAt) => set({ deliverAt }),
    setPayment: (payment) => set({ payment }),

    sendOrder: async () => {
      const { cart, guests, deliverAt, payment, number, stay } = get();
      if (!outbox && stay) setUpOutbox(stay.stay_token);
      const body = {
        items: cart.map((l) => ({
          menu_item_id: l.item.id,
          quantity: l.qty,
          size: l.size,
          addon_ids: l.addonIds,
          option_ids: l.optionIds ?? [],
          special_instructions: l.note.trim(),
        })),
        notes: `Takëme për ${guests}`, // read by the kitchen
        payment_method: payment,
        ...(deliverAt ? { deliver_at: new Date(deliverAt).toISOString() } : {}),
      };
      const result = await outbox!.submit(body, cart, newIdempotencyKey(`r${number}`));
      if (result.status === "rejected") {
        // Refused at once (sold out, paused, too soon…): the guest is still here, the cart stays
        if (result.error.status === 400 || result.error.status === 404) await get().loadMenu();
        if (result.error.detail === "ordering_paused") await get().refreshRoom();
        throw result.error;
      }
      set({ cart: [], deliverAt: null });
      report();
      return result.status === "sent" ? { queued: false, order: result.value } : { queued: true };
    },
    retryQueued: () => {
      if (outbox?.list().length) void outbox.retryNow();
    },
    setConn: (conn) => {
      const was = get().conn;
      set({ conn });
      if (conn === "live" && was !== "live") get().retryQueued();
    },
    dismissRejected: () => set({ rejected: false }),

    askFor: async (kind) => {
      await api.post(`${base()}/requests`, { kind, payment_method: "" }, headers());
      await get().refreshRequests();
    },
    cancelRequest: async (kind) => {
      const open = get().requests.find((r) => r.kind === kind);
      if (!open) return;
      await api.del(`${base()}/requests/${open.id}`, headers());
      await get().refreshRequests();
    },
  };
});
