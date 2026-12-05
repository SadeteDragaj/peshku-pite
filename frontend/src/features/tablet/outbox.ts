/* The tablet's order outbox: an order the guest sent is never lost, and never sent twice.
 *
 * Every order gets an Idempotency-Key and is written to localStorage *before* the first
 * attempt. Until the server answers it stays here and is sent again – after a backoff, when
 * the browser is back online, when the live connection returns, or after a reload. The
 * server answers a repeated key with the order it already made, so a retry whose first try
 * did go through (but the answer got lost) creates nothing new.
 *
 * Outcomes per attempt:
 *   2xx                           → sent: removed, onSent
 *   network error, 5xx, 408, 429  → kept, retried with backoff (and 401: kept until re-paired)
 *   other 4xx (sold out, paused)  → rejected: removed, onRejected (the guest is told)
 */

import { ApiError } from "../../lib/api";
import { backoffDelay } from "../../lib/realtime";

export interface OutboxEntry<L = unknown> {
  key: string;
  body: unknown;
  /** What the guest put in the cart, to show while waiting and to restore if refused. */
  lines: L[];
  createdAt: number;
  attempts: number;
}

export type AttemptResult<T> = { status: "sent"; value: T } | { status: "queued" } | { status: "rejected"; error: ApiError };

export interface OutboxOptions<T, L> {
  storageKey: string;
  send: (entry: OutboxEntry<L>) => Promise<T>;
  onChange?: (entries: OutboxEntry<L>[]) => void;
  onSent?: (entry: OutboxEntry<L>, value: T) => void;
  /** `immediate`: refused on submit's own attempt (submit's caller reports it) vs. later. */
  onRejected?: (entry: OutboxEntry<L>, error: ApiError, immediate: boolean) => void;
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

export function newIdempotencyKey(prefix = "o"): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${prefix}-${random}`.slice(0, 64);
}

const retryable = (e: unknown) =>
  !(e instanceof ApiError) || e.status >= 500 || e.status === 408 || e.status === 429 || e.status === 401;

export function createOutbox<T, L = unknown>(opts: OutboxOptions<T, L>) {
  const storage = opts.storage ?? safeStorage();
  const base = opts.baseDelayMs ?? 1_000;
  const max = opts.maxDelayMs ?? 30_000;
  let entries: OutboxEntry<L>[] = load();
  let flushing: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let disposed = false;

  function load(): OutboxEntry<L>[] {
    try {
      const raw = storage?.getItem(opts.storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e.key === "string") : [];
    } catch {
      return [];
    }
  }

  function save() {
    try {
      if (entries.length) storage?.setItem(opts.storageKey, JSON.stringify(entries));
      else storage?.removeItem(opts.storageKey);
    } catch {
      /* storage full / private mode: the queue still lives in memory */
    }
    opts.onChange?.([...entries]);
  }

  function remove(key: string) {
    entries = entries.filter((e) => e.key !== key);
    save();
  }

  async function attempt(entry: OutboxEntry<L>, immediate = false): Promise<AttemptResult<T>> {
    entry.attempts += 1;
    save();
    try {
      const value = await opts.send(entry);
      remove(entry.key);
      failures = 0;
      opts.onSent?.(entry, value);
      return { status: "sent", value };
    } catch (e) {
      if (retryable(e)) return { status: "queued" };
      remove(entry.key);
      opts.onRejected?.(entry, e as ApiError, immediate);
      return { status: "rejected", error: e as ApiError };
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (disposed || !entries.length) return;
    timer = setTimeout(() => void flush(), backoffDelay(failures++, base, max, opts.random));
  }

  /** Send everything waiting, oldest first; stops at the first one that can't go yet. */
  function flush(): Promise<void> {
    if (flushing) return flushing;
    clearTimeout(timer);
    flushing = (async () => {
      try {
        while (!disposed && entries.length) {
          const result = await attempt(entries[0]);
          if (result.status === "queued") {
            schedule();
            return;
          }
        }
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  return {
    list: () => [...entries],
    /**
     * Queue an order and try it once right away. Earlier orders still waiting go first, so the
     * kitchen gets them in the order the guest sent them.
     */
    async submit(body: unknown, lines: L[], key: string = newIdempotencyKey()): Promise<AttemptResult<T>> {
      const entry: OutboxEntry<L> = { key, body, lines, createdAt: Date.now(), attempts: 0 };
      entries = [...entries, entry];
      save(); // on disk before the first byte goes out
      if (flushing) await flushing;
      if (entries[0]?.key !== key) {
        void flush();
        return { status: "queued" };
      }
      clearTimeout(timer);
      const result = await attempt(entry, true);
      if (result.status === "queued") schedule();
      else if (entries.length) void flush();
      return result;
    },
    flush,
    /** Try now (back online / live again) instead of waiting out the backoff. */
    retryNow() {
      failures = 0;
      return flush();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}

export type Outbox<T, L> = ReturnType<typeof createOutbox<T, L>>;

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
