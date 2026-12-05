/* Zustand store for the guest tablet: table identity, menu, cart, tab and service requests. */

import { create } from "zustand";
import { ApiError, api, request } from "../../lib/api";
import type { ConnState } from "../../lib/realtime";
import { LEGACY_SLUG } from "../../lib/tenant";
import { NOTE_CHIPS } from "./i18n";
import { createOutbox, newIdempotencyKey, type Outbox, type OutboxEntry } from "./outbox";
import type {
  CartLine,
  Category,
  GuestRestaurant,
  GuestTable,
  Lang,
  Order,
  PaymentMethod,
  RequestKind,
  ServiceRequest,
  Tab,
} from "./types";

const keyStorage = (slug: string, n: number) => `tablio.tableKey.${slug}.${n}`;
/** Where tablets paired before multi-tenancy keep their key. */
const legacyKeyStorage = (n: number) => `pip.tableKey.${n}`;
const AGE_STORAGE = "pip.ageConfirmedSession";

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode – the key then lives only in memory */
  }
}

let uidCounter = 0;
const nextUid = () => `l${Date.now().toString(36)}${(uidCounter++).toString(36)}`;

/** unavailable: the restaurant is suspended or unknown – the guest app shows "currently unavailable". */
export type Phase = "loading" | "ready" | "badKey" | "offline" | "unavailable";
export type Panel = null | "service" | "about";
export type SendResult = { queued: false; order: Order } | { queued: true };

const outboxStorage = (slug: string, n: number) => `tablio.outbox.${slug}.${n}`;
/** Give up on one attempt after this long: the order stays queued and is sent again. */
const SEND_TIMEOUT_MS = 10_000;
let outbox: Outbox<Order, CartLine> | null = null;

interface TabletState {
  slug: string;
  tableNumber: number | null;
  key: string | null;
  table: GuestTable | null;
  restaurant: GuestRestaurant | null;
  phase: Phase;
  lang: Lang;
  menu: Category[] | null;
  cart: CartLine[];
  /** Note for the whole order ("bring the drinks first"). */
  orderNote: string;
  tab: Tab | null;
  requests: ServiceRequest[];
  ageOkSession: string | null;
  panel: Panel;
  toast: string | null;
  /** Live connection (TabletLayout keeps it up to date). */
  conn: ConnState;
  /** Orders saved on the tablet, not yet confirmed by the server. */
  outbox: OutboxEntry<CartLine>[];
  /** A queued order the server later refused (its lines are back in the cart). */
  rejected: boolean;

  init: (slug: string, tableNumber: number, keyFromUrl: string | null) => Promise<void>;
  setLang: (lang: Lang) => void;
  setPanel: (panel: Panel) => void;
  showToast: (text: string) => void;

  loadMenu: () => Promise<void>;
  refreshTab: () => Promise<void>;
  refreshRequests: () => Promise<void>;
  /** Called when staff clear the table: fresh session, empty cart. */
  resetSession: () => Promise<void>;

  confirmAge: () => void;
  needsAgeCheck: () => boolean;

  addLine: (line: Omit<CartLine, "uid">) => void;
  replaceLine: (uid: string, line: Omit<CartLine, "uid">) => void;
  setQty: (uid: string, qty: number) => void;
  removeLine: (uid: string) => void;
  setOrderNote: (note: string) => void;
  /** Tell the waiters the guest is choosing (basket count; 0 = emptied). Best effort. */
  reportActivity: (basket: number) => void;
  /** The owner changed name, colours or texts: fetch them again. */
  reloadRestaurant: () => Promise<void>;
  /** Queue the cart as an order and try to send it now. Throws if the server refuses it. */
  sendOrder: () => Promise<SendResult>;
  /** Send queued orders now (back online / live again). */
  retryQueued: () => void;
  setConn: (conn: ConnState) => void;
  dismissRejected: () => void;

  createRequest: (kind: RequestKind, method?: PaymentMethod) => Promise<void>;
  /** One tap: call the waiter, or cancel the call if one is open. Returns whether one is open now. */
  toggleWaiter: () => Promise<boolean>;
  cancelRequest: (kind: RequestKind) => Promise<void>;
  sendFeedback: (rating: number, tags: string[], comment: string) => Promise<void>;
}

const isUnavailable = (e: unknown) =>
  e instanceof ApiError && ((e.status === 403 && e.detail === "restaurant_unavailable") || e.status === 404);

const defaultLang = (s: { restaurant: GuestRestaurant | null }): Lang =>
  s.restaurant?.default_language === "en" ? "en" : "sq";

export const useTablet = create<TabletState>((set, get) => {
  const headers = () => ({ "X-Table-Key": get().key ?? "" });
  const guest = () => `/guest/${encodeURIComponent(get().slug)}`;
  const base = () => `${guest()}/tables/${get().tableNumber}`;

  /** One outbox per table; it survives reloads in localStorage. */
  function setUpOutbox(slug: string, tableNumber: number): Outbox<Order, CartLine> {
    outbox?.dispose();
    const box = createOutbox<Order, CartLine>({
      storageKey: outboxStorage(slug, tableNumber),
      send: async (entry) => {
        const abort = new AbortController();
        const timer = window.setTimeout(() => abort.abort(), SEND_TIMEOUT_MS);
        try {
          return await request<Order>(`${base()}/orders`, {
            method: "POST",
            body: JSON.stringify(entry.body),
            headers: { ...headers(), "Idempotency-Key": entry.key },
            signal: abort.signal,
          });
        } finally {
          window.clearTimeout(timer);
        }
      },
      onChange: (entries) => set({ outbox: entries }),
      onSent: () => void get().refreshTab(),
      onRejected: (entry, _error, immediate) => {
        if (immediate) return; // sendOrder reports it on the review screen
        // Refused later (e.g. sold out meanwhile): give the guest the lines back
        set({ cart: [...get().cart, ...entry.lines], rejected: true });
        void get().loadMenu();
      },
    });
    outbox = box;
    set({ outbox: box.list() });
    return box;
  }

  /** Run a table-scoped call; flips the screen to "bad key" / "offline" when needed. */
  async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      const result = await fn();
      if (get().phase === "offline") set({ phase: "ready" });
      return result;
    } catch (e) {
      if (isUnavailable(e)) set({ phase: "unavailable" });
      else if (e instanceof ApiError && e.status === 401) set({ phase: "badKey" });
      else if (!(e instanceof ApiError)) set({ phase: "offline" });
      return undefined;
    }
  }

  return {
    slug: LEGACY_SLUG,
    tableNumber: null,
    key: null,
    table: null,
    restaurant: null,
    phase: "loading",
    lang: "sq",
    menu: null,
    cart: [],
    orderNote: "",
    tab: null,
    requests: [],
    ageOkSession: readStorage(AGE_STORAGE),
    panel: null,
    toast: null,
    conn: "connecting",
    outbox: [],
    rejected: false,

    init: async (slug, tableNumber, keyFromUrl) => {
      // A tablet paired before multi-tenancy keeps its key under the old name: adopt it
      const legacy = slug === LEGACY_SLUG ? readStorage(legacyKeyStorage(tableNumber)) : null;
      const stored = readStorage(keyStorage(slug, tableNumber)) ?? legacy;
      const key = keyFromUrl ?? stored;
      if (key && key !== readStorage(keyStorage(slug, tableNumber))) writeStorage(keyStorage(slug, tableNumber), key);
      set({ slug, tableNumber, key, phase: key ? "loading" : "badKey" });
      // Without a key the welcome screen still shows who the restaurant is
      if (!key) void api.get<GuestRestaurant>(`${guest()}/restaurant`).then((restaurant) => set({ restaurant }), () => {});
      setUpOutbox(slug, tableNumber);
      if (!key) return;

      try {
        const [restaurant, table] = await Promise.all([
          api.get<GuestRestaurant>(`${guest()}/restaurant`),
          api.get<GuestTable>(base(), headers()),
        ]);
        set({ restaurant, table, phase: "ready" });
      } catch (e) {
        if (isUnavailable(e)) return set({ phase: "unavailable" });
        const badKey = e instanceof ApiError && e.status === 401;
        set({ phase: badKey ? "badKey" : "offline" });
        // The offline and unavailable screens promise a retry – keep trying until the server answers.
        if (!badKey) window.setTimeout(() => void get().init(slug, tableNumber, null), 3000);
        return;
      }
      await Promise.all([get().loadMenu(), get().refreshTab(), get().refreshRequests()]);
      get().retryQueued(); // orders left from before a reload
    },

    setLang: (lang) => set({ lang }),
    setPanel: (panel) => set({ panel }),
    showToast: (text) => {
      set({ toast: text });
      window.setTimeout(() => {
        if (get().toast === text) set({ toast: null });
      }, 1800);
    },

    loadMenu: async () => {
      const menu = await guarded(() => api.get<Category[]>(`${guest()}/menu`));
      if (menu) set({ menu });
    },
    refreshTab: async () => {
      const tab = await guarded(() => api.get<Tab>(`${base()}/tab`, headers()));
      if (tab) set({ tab });
    },
    refreshRequests: async () => {
      const requests = await guarded(() => api.get<ServiceRequest[]>(`${base()}/requests`, headers()));
      if (requests) set({ requests });
    },
    resetSession: async () => {
      const table = await guarded(() => api.get<GuestTable>(base(), headers()));
      set({ cart: [], orderNote: "", tab: null, requests: [], panel: null, lang: defaultLang(get()), ...(table ? { table } : {}) });
      await get().refreshTab();
    },

    confirmAge: () => {
      const session = get().table?.session_id ?? null;
      if (session) writeStorage(AGE_STORAGE, session);
      set({ ageOkSession: session });
    },
    needsAgeCheck: () => {
      const { table, ageOkSession } = get();
      return !table || ageOkSession !== table.session_id;
    },

    addLine: (line) => {
      // Merge with an identical line instead of listing it twice
      const same = get().cart.find(
        (l) =>
          l.item.id === line.item.id &&
          l.size === line.size &&
          l.note === line.note &&
          l.addonIds.join() === line.addonIds.join() &&
          (l.optionIds ?? []).join() === (line.optionIds ?? []).join() &&
          l.chips.join() === line.chips.join(),
      );
      if (same) get().setQty(same.uid, same.qty + line.qty);
      else set({ cart: [...get().cart, { ...line, uid: nextUid() }] });
    },
    replaceLine: (uid, line) => set({ cart: get().cart.map((l) => (l.uid === uid ? { ...line, uid } : l)) }),
    setQty: (uid, qty) =>
      set({
        cart:
          qty <= 0
            ? get().cart.filter((l) => l.uid !== uid)
            : get().cart.map((l) => (l.uid === uid ? { ...l, qty: Math.min(qty, 50) } : l)),
      }),
    removeLine: (uid) => set({ cart: get().cart.filter((l) => l.uid !== uid) }),
    setOrderNote: (orderNote) => set({ orderNote: orderNote.slice(0, 300) }),

    sendOrder: async () => {
      const cart = get().cart;
      const items = cart.map((l) => ({
        menu_item_id: l.item.id,
        quantity: l.qty,
        size: l.size,
        addon_ids: l.addonIds,
        option_ids: l.optionIds ?? [],
        special_instructions: [
          ...l.chips.map((id) => NOTE_CHIPS.find((c) => c.id === id)?.sq ?? id),
          l.note.trim(),
        ]
          .filter(Boolean)
          .join(", "),
      }));
      const box = outbox ?? setUpOutbox(get().slug, get().tableNumber ?? 0);
      const notes = get().orderNote.trim();
      const result = await box.submit({ items, notes }, cart, newIdempotencyKey(`t${get().tableNumber}`));
      if (result.status === "rejected") {
        // Refused at once (sold out, ordering paused…): the guest is still here, the cart stays
        if (result.error.status === 400) await get().loadMenu();
        throw result.error;
      }
      set({ cart: [], orderNote: "" });
      if (result.status === "sent") return { queued: false, order: result.value };
      return { queued: true };
    },
    reportActivity: (basket) => {
      if (!get().key || !get().tableNumber) return;
      void api.post(`${base()}/activity`, { basket: Math.min(basket, 500) }, headers()).catch(() => {});
    },
    reloadRestaurant: async () => {
      const restaurant = await guarded(() => api.get<GuestRestaurant>(`${guest()}/restaurant`));
      if (restaurant) set({ restaurant });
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

    createRequest: async (kind, method = "") => {
      await api.post(`${base()}/requests`, { kind, payment_method: method }, headers());
      await get().refreshRequests();
    },
    toggleWaiter: async () => {
      const open = get().requests.some((r) => r.kind === "waiter");
      if (open) await get().cancelRequest("waiter");
      else await get().createRequest("waiter");
      return !open;
    },
    cancelRequest: async (kind) => {
      const req = get().requests.find((r) => r.kind === kind);
      if (!req) return;
      await api.del(`${base()}/requests/${req.id}`, headers());
      await get().refreshRequests();
    },
    sendFeedback: async (rating, tags, comment) => {
      await api.post(`${base()}/feedback`, { rating, tags, comment }, headers());
    },
  };
});

