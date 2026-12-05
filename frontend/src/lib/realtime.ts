/* Live updates for every screen: one WebSocket that survives a busy evening.
 *
 * Protocol (backend app/api/ws.py):
 *   → connect with ?…&last_seq=<n> after the first time
 *   ← {"event":"hello","seq":<latest>}           first message, every time
 *   ← {"event":"resync_required","seq":<latest>} missed too much: reload everything
 *   ← events {"event":…, "seq":<n>, …}           in seq order; replayed ones first
 *   → "ping" (any text)  ← {"event":"pong"}       heartbeat
 *
 * What this client guarantees to its screen:
 *   - onEvent gets each numbered event once, in order (a replay that overlaps live is deduped);
 *   - onResync is called when the screen must reload from the API: on the first connection,
 *     when the server asks, and when the server's log went backwards (restored database);
 *   - reconnects with exponential backoff + jitter (a restart doesn't get 200 tablets at once),
 *     at once when the browser comes back online;
 *   - a link that silently died (Wi-Fi gone, no close frame) is noticed by the heartbeat;
 *   - onState says what to show: connecting → live → reconnecting / offline.
 */

export type ConnState = "connecting" | "live" | "reconnecting" | "offline";

export interface RealtimeEvent {
  event: string;
  seq?: number;
  [key: string]: unknown;
}

interface SocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface RealtimeOptions {
  /** URL without last_seq; may refresh credentials first. */
  url: () => string | Promise<string>;
  onEvent: (evt: RealtimeEvent) => void;
  /** Reload the screen's data from the API. */
  onResync: () => void;
  onState?: (state: ConnState) => void;
  /* Tunables / test seams */
  pingEveryMs?: number;
  silentAfterMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
  createSocket?: (url: string) => SocketLike;
  isOnline?: () => boolean;
  /** Window-like target for "online"/"offline"; null to skip. */
  events?: Pick<Window, "addEventListener" | "removeEventListener"> | null;
}

export interface RealtimeHandle {
  close: () => void;
  state: () => ConnState;
  lastSeq: () => number | null;
}

/** Delay before reconnect attempt `attempt` (0-based): base·2^attempt, capped, jittered to 50–100 %. */
export function backoffDelay(attempt: number, base: number, max: number, random: () => number = Math.random): number {
  const ceiling = Math.min(max, base * 2 ** Math.min(attempt, 16));
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}

export function connectRealtime(opts: RealtimeOptions): RealtimeHandle {
  const pingEvery = opts.pingEveryMs ?? 20_000;
  const silentAfter = opts.silentAfterMs ?? 45_000;
  const base = opts.baseDelayMs ?? 500;
  const max = opts.maxDelayMs ?? 30_000;
  const random = opts.random ?? Math.random;
  const createSocket = opts.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const isOnline = opts.isOnline ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const target = opts.events === undefined ? (typeof window === "undefined" ? null : window) : opts.events;

  let socket: SocketLike | null = null;
  let state: ConnState = "connecting";
  let lastSeq: number | null = null;
  let attempt = 0;
  let closed = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let lastHeard = Date.now();

  const setState = (next: ConnState) => {
    if (next === state) return;
    state = next;
    opts.onState?.(next);
  };

  const stopHeartbeat = () => {
    if (pingTimer !== undefined) clearInterval(pingTimer);
    pingTimer = undefined;
  };

  const scheduleReconnect = () => {
    if (closed) return;
    clearTimeout(retryTimer);
    setState(isOnline() ? "reconnecting" : "offline");
    const delay = backoffDelay(attempt++, base, max, random);
    retryTimer = setTimeout(() => void open(), delay);
  };

  const handle = (msg: RealtimeEvent) => {
    if (msg.event === "pong") return;
    if (msg.event === "hello") {
      attempt = 0;
      setState("live");
      const latest = typeof msg.seq === "number" ? msg.seq : 0;
      if (lastSeq === null || latest < lastSeq) {
        // First connection, or the server's log went backwards: start from a full load
        lastSeq = latest;
        opts.onResync();
      }
      return;
    }
    if (msg.event === "resync_required") {
      lastSeq = typeof msg.seq === "number" ? msg.seq : lastSeq;
      opts.onResync();
      return;
    }
    if (typeof msg.seq === "number") {
      if (lastSeq !== null && msg.seq <= lastSeq) return; // already applied
      lastSeq = msg.seq;
    }
    opts.onEvent(msg);
  };

  async function open() {
    if (closed) return;
    let url: string;
    try {
      url = await opts.url();
    } catch {
      scheduleReconnect();
      return;
    }
    if (closed) return;
    if (lastSeq !== null) url += `${url.includes("?") ? "&" : "?"}last_seq=${lastSeq}`;
    const ws = createSocket(url);
    socket = ws;
    lastHeard = Date.now();

    ws.onopen = () => {
      lastHeard = Date.now();
      stopHeartbeat();
      pingTimer = setInterval(() => {
        if (Date.now() - lastHeard > silentAfter) {
          // No answer, not even to pings: the link is dead even if the browser hasn't noticed
          ws.close();
          ws.onclose?.({});
          return;
        }
        try {
          ws.send("ping");
        } catch {
          /* closing anyway */
        }
      }, pingEvery);
    };
    ws.onmessage = (e) => {
      if (socket !== ws) return;
      lastHeard = Date.now();
      let msg: RealtimeEvent;
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      handle(msg);
    };
    ws.onerror = () => {
      /* onclose follows */
    };
    ws.onclose = () => {
      if (socket !== ws) return; // an old socket we already gave up on
      socket = null;
      stopHeartbeat();
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      scheduleReconnect();
    };
  }

  const onOnline = () => {
    if (closed || socket) return;
    // Back online: try now instead of waiting out the backoff
    clearTimeout(retryTimer);
    attempt = 0;
    setState("reconnecting");
    void open();
  };
  const onOffline = () => {
    if (!closed && state !== "live") setState("offline");
  };
  target?.addEventListener("online", onOnline);
  target?.addEventListener("offline", onOffline);

  opts.onState?.(state);
  void open();

  return {
    close: () => {
      closed = true;
      clearTimeout(retryTimer);
      stopHeartbeat();
      target?.removeEventListener("online", onOnline);
      target?.removeEventListener("offline", onOffline);
      const ws = socket;
      socket = null;
      if (ws) {
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        ws.close();
      }
    },
    state: () => state,
    lastSeq: () => lastSeq,
  };
}
