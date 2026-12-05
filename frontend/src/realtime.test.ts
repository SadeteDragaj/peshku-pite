/* The live connection: reconnect with backoff, resume from the last seq, never apply an event twice. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backoffDelay, connectRealtime, type ConnState, type RealtimeEvent } from "./lib/realtime";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  // server side
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  push(msg: object) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

const last = () => FakeSocket.all[FakeSocket.all.length - 1];

function setup(extra: Partial<Parameters<typeof connectRealtime>[0]> = {}) {
  const events: RealtimeEvent[] = [];
  const states: ConnState[] = [];
  const resyncs = vi.fn();
  let online = true;
  const handle = connectRealtime({
    url: () => "ws://x/ws/orders?token=t",
    onEvent: (e) => events.push(e),
    onResync: resyncs,
    onState: (s) => states.push(s),
    createSocket: (url) => new FakeSocket(url),
    random: () => 1, // no jitter: delays are exactly base·2^n
    isOnline: () => online,
    events: null,
    ...extra,
  });
  return { handle, events, states, resyncs, setOnline: (v: boolean) => (online = v) };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("backoff", () => {
  it("doubles, is capped and jittered to 50–100 %", () => {
    expect([0, 1, 2, 3].map((n) => backoffDelay(n, 500, 30_000, () => 1))).toEqual([500, 1000, 2000, 4000]);
    expect(backoffDelay(20, 500, 30_000, () => 1)).toBe(30_000);
    expect(backoffDelay(3, 500, 30_000, () => 0)).toBe(2000);
    for (let i = 0; i < 50; i++) {
      const d = backoffDelay(4, 500, 30_000);
      expect(d).toBeGreaterThanOrEqual(4000);
      expect(d).toBeLessThanOrEqual(8000);
    }
  });
});

describe("connectRealtime", () => {
  it("loads everything on the first hello, then applies live events", async () => {
    const { events, states, resyncs } = setup();
    await flush();
    expect(last().url).toBe("ws://x/ws/orders?token=t");
    last().open();
    last().push({ event: "hello", seq: 7 });
    expect(resyncs).toHaveBeenCalledTimes(1);
    last().push({ event: "order_created", seq: 8 });
    expect(events.map((e) => e.seq)).toEqual([8]);
    expect(states).toEqual(["connecting", "live"]);
  });

  it("reconnects with backoff and resumes from the last seq without reloading", async () => {
    const { events, states, resyncs } = setup();
    await flush();
    last().open();
    last().push({ event: "hello", seq: 3 });
    last().push({ event: "order_created", seq: 4 });
    last().drop();
    expect(states.at(-1)).toBe("reconnecting");

    await vi.advanceTimersByTimeAsync(499);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(last().url).toBe("ws://x/ws/orders?token=t&last_seq=4");
    last().drop(); // the server is still down
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(3);

    last().open();
    last().push({ event: "hello", seq: 6 });
    // replay of what was missed, then a live copy of the same event racing it
    last().push({ event: "order_created", seq: 5 });
    last().push({ event: "order_status_changed", seq: 6 });
    last().push({ event: "order_status_changed", seq: 6 });
    last().push({ event: "order_created", seq: 4 });
    expect(events.map((e) => e.seq)).toEqual([4, 5, 6]);
    expect(resyncs).toHaveBeenCalledTimes(1); // only the very first load
    expect(states.at(-1)).toBe("live");

    // backoff starts over after a good connection
    last().drop();
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeSocket.all).toHaveLength(4);
  });

  it("reloads when the server says the gap is too big", async () => {
    const { handle, resyncs } = setup();
    await flush();
    last().open();
    last().push({ event: "hello", seq: 1 });
    last().drop();
    await vi.advanceTimersByTimeAsync(500);
    last().open();
    last().push({ event: "hello", seq: 900 });
    last().push({ event: "resync_required", seq: 900 });
    expect(resyncs).toHaveBeenCalledTimes(2);
    expect(handle.lastSeq()).toBe(900);
  });

  it("reloads when the server's log went backwards (database restored)", async () => {
    const { handle, resyncs } = setup();
    await flush();
    last().open();
    last().push({ event: "hello", seq: 50 });
    last().drop();
    await vi.advanceTimersByTimeAsync(500);
    last().open();
    last().push({ event: "hello", seq: 10 });
    expect(resyncs).toHaveBeenCalledTimes(2);
    expect(handle.lastSeq()).toBe(10);
  });

  it("pings, and treats a silent link as dead", async () => {
    const { states } = setup({ pingEveryMs: 1000, silentAfterMs: 2500 });
    await flush();
    last().open();
    last().push({ event: "hello", seq: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(last().sent).toEqual(["ping"]);
    last().push({ event: "pong" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(last().closed).toBe(false);
    await vi.advanceTimersByTimeAsync(2000); // no answer for > 2.5 s
    expect(FakeSocket.all[0].closed).toBe(true);
    expect(states.at(-1)).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("says offline when the browser is offline, and retries at once when it is back", async () => {
    const target = new EventTarget();
    const { states, setOnline } = setup({ events: target as unknown as Window });
    await flush();
    last().open();
    last().push({ event: "hello", seq: 0 });
    setOnline(false);
    last().drop();
    expect(states.at(-1)).toBe("offline");
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(60_000);
      last().drop();
    }
    const before = FakeSocket.all.length;
    setOnline(true);
    target.dispatchEvent(new Event("online"));
    await flush();
    expect(FakeSocket.all.length).toBe(before + 1);
  });

  it("close() stops everything", async () => {
    const { handle } = setup();
    await flush();
    last().open();
    handle.close();
    expect(last().closed).toBe(true);
    last().drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });
});
