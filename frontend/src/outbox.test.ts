/* The tablet's outbox: an order is never lost (survives offline and reloads) and never sent as
 * two different orders (one Idempotency-Key per order, reused on every retry). */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./lib/api";
import { createOutbox, newIdempotencyKey, type OutboxEntry } from "./features/tablet/outbox";
import { useTablet } from "./features/tablet/store";
import type { CartLine, MenuItem } from "./features/tablet/types";

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const offline = () => Promise.reject(new TypeError("Failed to fetch"));

function box(send: (e: OutboxEntry<string>) => Promise<string>, storage = new MemoryStorage()) {
  const sent: string[] = [];
  const rejected: [string, number, boolean][] = [];
  const outbox = createOutbox<string, string>({
    storageKey: "q",
    send,
    storage,
    random: () => 1,
    baseDelayMs: 1000,
    onSent: (e) => sent.push(e.key),
    onRejected: (e, err, immediate) => rejected.push([e.key, err.status, immediate]),
  });
  return { outbox, storage, sent, rejected };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("outbox", () => {
  it("keys are valid Idempotency-Keys and unique", () => {
    const keys = new Set(Array.from({ length: 200 }, () => newIdempotencyKey("t7")));
    expect(keys.size).toBe(200);
    for (const k of keys) expect(k).toMatch(/^[A-Za-z0-9_\-:.]{8,64}$/);
  });

  it("sends at once when online", async () => {
    const send = vi.fn(async (e: OutboxEntry<string>) => `order-for-${e.key}`);
    const { outbox, storage } = box(send);
    const result = await outbox.submit({ items: [1] }, ["fish"], "key-0001");
    expect(result).toEqual({ status: "sent", value: "order-for-key-0001" });
    expect(outbox.list()).toEqual([]);
    expect(storage.getItem("q")).toBeNull();
  });

  it("keeps the order on disk while offline and retries with the same key", async () => {
    let up = false;
    const keys: string[] = [];
    const send = vi.fn(async (e: OutboxEntry<string>) => {
      keys.push(e.key);
      if (!up) return offline();
      return "o-1";
    });
    const { outbox, storage, sent } = box(send);
    expect(await outbox.submit({ items: [1] }, ["fish"], "key-0001")).toEqual({ status: "queued" });
    expect(JSON.parse(storage.getItem("q")!)[0].key).toBe("key-0001"); // survives a reload
    await vi.advanceTimersByTimeAsync(1000); // retry 1: still offline
    await vi.advanceTimersByTimeAsync(2000); // retry 2: still offline
    up = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(keys).toEqual(["key-0001", "key-0001", "key-0001", "key-0001"]);
    expect(sent).toEqual(["key-0001"]);
    expect(outbox.list()).toEqual([]);
  });

  it("a server error or timeout is retried; a refusal is not", async () => {
    const answers: unknown[] = [new ApiError(503, "busy"), new ApiError(429, "slow down"), "ok"];
    const { outbox, sent } = box(async () => {
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return a as string;
    });
    await outbox.submit({}, [], "key-0001");
    await vi.advanceTimersByTimeAsync(1000 + 2000);
    expect(sent).toEqual(["key-0001"]);

    const refused = box(async () => {
      throw new ApiError(409, "ordering_paused");
    });
    const r = await refused.outbox.submit({}, ["fish"], "key-0002");
    expect(r.status).toBe("rejected");
    expect(refused.rejected).toEqual([["key-0002", 409, true]]);
    expect(refused.outbox.list()).toEqual([]);
  });

  it("a queued order refused later is handed back, flagged as not immediate", async () => {
    let call = 0;
    const { outbox, rejected } = box(async () => {
      call += 1;
      if (call === 1) return offline();
      throw new ApiError(400, "Sold out: Levrek");
    });
    await outbox.submit({}, ["fish"], "key-0001");
    await vi.advanceTimersByTimeAsync(1000);
    expect(rejected).toEqual([["key-0001", 400, false]]);
    expect(outbox.list()).toEqual([]);
  });

  it("keeps the guest's order of orders: a new one waits behind a queued one", async () => {
    let up = false;
    const order: string[] = [];
    const { outbox } = box(async (e) => {
      if (!up) return offline();
      order.push(e.key);
      return e.key;
    });
    await outbox.submit({}, [], "key-first");
    up = true;
    const second = await outbox.submit({}, [], "key-second");
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["key-first", "key-second"]);
    expect(second.status).toBe("queued");
    expect(outbox.list()).toEqual([]);
  });

  it("picks up orders left from before a reload", async () => {
    const storage = new MemoryStorage();
    storage.setItem("q", JSON.stringify([{ key: "key-left", body: {}, lines: ["fish"], createdAt: 1, attempts: 2 }]));
    const { outbox, sent } = box(async () => "o-1", storage);
    expect(outbox.list().map((e) => e.key)).toEqual(["key-left"]);
    await outbox.retryNow();
    expect(sent).toEqual(["key-left"]);
  });

  it("ignores a corrupt queue instead of crashing the tablet", () => {
    const storage = new MemoryStorage();
    storage.setItem("q", "{not json");
    expect(box(async () => "x", storage).outbox.list()).toEqual([]);
  });
});

describe("tablet sendOrder", () => {
  const item = { id: "m-1", name: "Levrek", price: 12 } as unknown as MenuItem;
  const line: CartLine = { uid: "l1", item, qty: 2, size: "", addonIds: [], chips: [], note: "" };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    localStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "t-7", number: 7 }), { status: 200 }));
    useTablet.setState({ slug: "peshku-i-pite", tableNumber: 7, key: "k", cart: [line], rejected: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  const orderCalls = () => fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/orders") && init?.method === "POST");

  it("offline: the order is queued on the tablet, the cart is emptied, and it goes out later with the same key", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/orders") && init?.method === "POST") throw new TypeError("Failed to fetch");
      return new Response("{}", { status: 200 });
    });
    const result = await useTablet.getState().sendOrder();
    expect(result).toEqual({ queued: true });
    expect(useTablet.getState().cart).toEqual([]);
    expect(useTablet.getState().outbox).toHaveLength(1);
    expect(localStorage.getItem("tablio.outbox.peshku-i-pite.7")).toContain("Levrek");

    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: "o-1", items: [] }), { status: 201 }));
    useTablet.getState().setConn("reconnecting");
    useTablet.getState().setConn("live"); // live again → queued orders go out
    await vi.waitFor(() => expect(useTablet.getState().outbox).toHaveLength(0));
    const keys = orderCalls().map(([, init]) => (init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toMatch(/^t7-/);
  });

  it("refused at once: the error reaches the review screen and the cart is kept", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).endsWith("/orders") && init?.method === "POST"
        ? new Response(JSON.stringify({ detail: "ordering_paused" }), { status: 409 })
        : new Response("[]", { status: 200 }),
    );
    await expect(useTablet.getState().sendOrder()).rejects.toMatchObject({ status: 409, detail: "ordering_paused" });
    expect(useTablet.getState().cart).toEqual([line]);
    expect(useTablet.getState().outbox).toEqual([]);
  });
});
