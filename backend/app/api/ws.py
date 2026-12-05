"""Real-time: WebSocket endpoint, groups, and the ordered publisher.

Connect (credentials are checked once, when the socket opens):

* staff screens:  ``/ws/orders?token=<access token>`` (any staff role), or a paired kitchen
  display's device token
* table tablets:  ``/ws/orders?slug=<restaurant>&table=<number>&key=<device key>``
  (no ``slug`` = settings.LEGACY_TENANT_SLUG, for tablets set up before multi-tenancy)
* add ``&last_seq=<n>`` when reconnecting: every event after ``n`` the screen may see is
  replayed first (or ``resync_required`` if it missed more than EVENT_REPLAY_LIMIT).

The first message is always ``{"event": "hello", "seq": <latest>}``. Every event carries the
restaurant's ``seq``; screens remember the last one. Clients send ``ping`` (any text) and get
``{"event": "pong"}``, so a dead link is noticed within seconds.

Delivery (SignalR-style groups): a connection joins
``staff[restaurant][role][branch | *]`` or ``tablets[restaurant][table]``. ``ROUTES`` says which
roles and which tablets get each event type; ``should_receive`` is the same rule for one
subscriber and is what the tests check the groups against.

Ordering: events are logged with the change (``app.services.events``). Right after commit the
request publishes (one publisher per restaurant at a time, reading the log in ``seq`` order,
plus a poller as safety net) and puts each event on the queue of every recipient;
one writer per connection sends its queue in order. A slow or dead screen is disconnected
(it reconnects and replays) instead of holding up the others.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy import delete, func, select

from app.core.config import settings
from app.core.deps import get_db, tenant_context_for
from app.core.security import STAFF_ROLES, Role, decode_token
from app.core.tenant import system_scope
from app.models.event import Event
from app.models.table import Table
from app.models.tenant import Device, DeviceKind, Membership, Restaurant, RestaurantStatus
from app.models.user import User
from app.services.events import event_branch_id, event_table_id

router = APIRouter()
log = logging.getLogger("tablio.realtime")

SEND_TIMEOUT_S = 5
QUEUE_MAX = 1000  # events waiting for one screen before it is dropped (it then resyncs)
POLL_S = 2.0  # safety-net poll of the log (commits from other processes, interrupted requests)
PRUNE_EVERY_S = 3600

# --------------------------------------------------------------------------- routing
ALL_STAFF = frozenset(STAFF_ROLES)
FLOOR = frozenset({Role.OWNER, Role.MANAGER, Role.WAITER})
MANAGERS = frozenset({Role.OWNER, Role.MANAGER})

# event type → (staff roles that get it, which tablets get it: None | "table" | "pause" | "all")
ROUTES: dict[str, tuple[frozenset[str], str | None]] = {
    "order_created": (ALL_STAFF, "table"),
    "order_status_changed": (ALL_STAFF, "table"),
    "order_closed": (ALL_STAFF, "table"),
    "order_split": (ALL_STAFF, "table"),
    "service_request": (FLOOR, "table"),
    "service_request_closed": (FLOOR, "table"),
    "table_transferred": (FLOOR, None),
    "table_cleared": (FLOOR, "table"),
    "ordering_paused": (FLOOR, "pause"),  # one table, or every tablet of a branch
    "menu_changed": (ALL_STAFF, "all"),
    "staff_changed": (MANAGERS, None),
    # Phase 5 – role dashboards
    "order_item_done": (ALL_STAFF, None),
    "order_picked_up": (ALL_STAFF, None),
    "order_moved": (ALL_STAFF, "table"),  # orders moved / merged onto this table: its tablet reloads the tab
    "service_request_acknowledged": (FLOOR, None),
    "tab_closed": (FLOOR, None),
    "table_activity": (FLOOR, None),  # a guest started a basket, or a waiter seated a walk-in
    "settings_changed": (ALL_STAFF, None),
    "branding_changed": (ALL_STAFF, "all"),  # tablets reload the restaurant's look
}
_DEFAULT_ROUTE = (ALL_STAFF, None)


def route(event_type: str) -> tuple[frozenset[str], str | None]:
    return ROUTES.get(event_type, _DEFAULT_ROUTE)


@dataclass(frozen=True)
class Subscriber:
    restaurant_id: str
    kind: str  # "staff" | "table"
    table_id: str | None = None
    branch_ids: frozenset[str] = frozenset()  # staff limited to some branches; empty = all
    role: str | None = None  # staff role; None = every staff event (tests, tools)
    branch_id: str | None = None  # a tablet's branch


def should_receive(sub: Subscriber, message: dict) -> bool:
    """The delivery rule for one subscriber (the groups implement exactly this)."""
    if not message.get("restaurant_id") or message.get("restaurant_id") != sub.restaurant_id:
        return False
    roles, tablets = route(message.get("event", ""))
    branch = event_branch_id(message)
    if sub.kind == "staff":
        if sub.role is not None and sub.role not in roles:
            return False
        return not (sub.branch_ids and branch and branch not in sub.branch_ids)
    if tablets == "all":
        return True
    table = event_table_id(message)
    if tablets in ("table", "pause") and table:
        return table == sub.table_id
    if tablets == "pause":
        return branch is None or branch == sub.branch_id
    return False


# --------------------------------------------------------------------------- connections
@dataclass(eq=False)
class Conn:
    ws: WebSocket
    sub: Subscriber
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=QUEUE_MAX))
    sent_seq: int = 0  # highest seq already sent: the writer skips anything at or below it
    dropped: bool = False


class ConnectionManager:
    """Groups of open sockets + the per-process publisher."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        # staff[rid][role | None][branch_id | "*"] / tablets[rid][table_id]
        self._staff: dict[str, dict[str | None, dict[str, set[Conn]]]] = {}
        self._tablets: dict[str, dict[str, set[Conn]]] = {}
        self._cursor: dict[str, int] = {}  # last seq published per restaurant
        self._locks: dict[str, asyncio.Lock] = {}
        self._task: asyncio.Task | None = None
        self._last_prune = 0.0
        self._started_at = datetime.now(timezone.utc)
        self.session_factory = None  # set at startup (and by tests)

    # ---- groups -----------------------------------------------------------
    def _keys(self, sub: Subscriber) -> list[str]:
        return sorted(sub.branch_ids) or ["*"]

    def register(self, conn: Conn) -> None:
        sub = conn.sub
        if sub.kind == "staff":
            by_branch = self._staff.setdefault(sub.restaurant_id, {}).setdefault(sub.role, {})
            for key in self._keys(sub):
                by_branch.setdefault(key, set()).add(conn)
        else:
            self._tablets.setdefault(sub.restaurant_id, {}).setdefault(sub.table_id or "", set()).add(conn)

    def unregister(self, conn: Conn) -> None:
        sub = conn.sub
        if sub.kind == "staff":
            by_branch = self._staff.get(sub.restaurant_id, {}).get(sub.role, {})
            for key in self._keys(sub):
                by_branch.get(key, set()).discard(conn)
        else:
            self._tablets.get(sub.restaurant_id, {}).get(sub.table_id or "", set()).discard(conn)

    def connections(self) -> int:
        staff = {c for r in self._staff.values() for b in r.values() for conns in b.values() for c in conns}
        return len(staff) + sum(len(c) for r in self._tablets.values() for c in r.values())

    def recipients(self, message: dict) -> set[Conn]:
        rid = message.get("restaurant_id")
        if not rid:
            return set()
        roles, tablets = route(message.get("event", ""))
        branch = event_branch_id(message)
        out: set[Conn] = set()
        for role, by_branch in self._staff.get(rid, {}).items():
            if role is not None and role not in roles:
                continue
            if branch:
                out |= by_branch.get(branch, set()) | by_branch.get("*", set())
            else:
                for conns in by_branch.values():
                    out |= conns
        if tablets:
            by_table = self._tablets.get(rid, {})
            table = event_table_id(message)
            if tablets == "all":
                for conns in by_table.values():
                    out |= conns
            elif table:
                out |= by_table.get(table, set())
            elif tablets == "pause":
                for conns in by_table.values():
                    out |= {c for c in conns if branch is None or c.sub.branch_id == branch}
        return out

    # ---- sending ----------------------------------------------------------
    def enqueue(self, conn: Conn, message: dict) -> None:
        if conn.dropped:
            return
        try:
            conn.queue.put_nowait(message)
        except asyncio.QueueFull:
            # Too far behind: drop it; it reconnects and replays from its last seq
            conn.dropped = True  # the writer stops at its next message
            log.warning("ws queue full, dropping connection", extra={"restaurant_id": conn.sub.restaurant_id})

    def dispatch(self, message: dict) -> int:
        targets = self.recipients(message)
        for conn in targets:
            self.enqueue(conn, message)
        return len(targets)

    async def writer(self, conn: Conn) -> None:
        """Send this connection's queue, in order. Returns when the socket is done."""
        while True:
            message = await conn.queue.get()
            if conn.dropped:
                return
            seq = message.get("seq")
            if seq is not None:
                if seq <= conn.sent_seq:
                    continue  # already sent in the replay
                conn.sent_seq = seq
            try:
                await asyncio.wait_for(conn.ws.send_json(message), SEND_TIMEOUT_S)
            except Exception:  # noqa: BLE001 – gone or too slow; it reconnects and replays
                return

    # ---- publisher --------------------------------------------------------
    def notify(self, restaurant_id: str, first_seq: int) -> None:
        """Events from *first_seq* on were just committed (first time: start the cursor there)."""
        if restaurant_id not in self._cursor:
            self._cursor[restaurant_id] = first_seq - 1

    def _lock(self, rid: str) -> asyncio.Lock:
        lock = self._locks.get(rid)
        if lock is None:
            lock = self._locks[rid] = asyncio.Lock()
        return lock

    async def publish_pending(self, rid: str) -> int:
        """Send every logged event of *rid* not sent yet, in seq order. One publisher at a time
        per restaurant, so no screen ever gets seq n+1 before n."""
        factory = self.session_factory
        if factory is None:
            return 0
        sent = 0
        async with self._lock(rid):
            if rid not in self._cursor:
                await self._init_cursor(rid)
            while True:
                async with factory() as db:
                    with system_scope():
                        rows = (
                            (
                                await db.execute(
                                    select(Event)
                                    .where(Event.restaurant_id == rid, Event.seq > self._cursor[rid])
                                    .order_by(Event.seq)
                                    .limit(200)
                                )
                            )
                            .scalars()
                            .all()
                        )
                for evt in rows:
                    self.dispatch(envelope(evt))
                    self._cursor[rid] = evt.seq
                sent += len(rows)
                if len(rows) < 200:
                    return sent

    async def _init_cursor(self, rid: str) -> None:
        """A restaurant this process has not seen yet (e.g. created on another process after we
        started): everything logged since this process started is still to be sent."""
        async with self.session_factory() as db:
            with system_scope():
                before = (
                    await db.execute(
                        select(func.max(Event.seq)).where(
                            Event.restaurant_id == rid, Event.created_at < self._started_at
                        )
                    )
                ).scalar_one_or_none()
        self._cursor.setdefault(rid, before or 0)

    async def start(self, session_factory, poll: bool = True) -> None:
        """At startup: remember where every restaurant's log is, so only new events are sent,
        and start the safety-net poller."""
        self.session_factory = session_factory
        self._started_at = datetime.now(timezone.utc)
        async with session_factory() as db:
            with system_scope():
                rows = (await db.execute(select(Restaurant.id, Restaurant.event_seq))).all()
        self._cursor = {rid: seq for rid, seq in rows}
        if poll:
            self._task = asyncio.get_running_loop().create_task(self._poll(), name="tablio-publisher")

    async def stop(self) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()

    async def _poll(self) -> None:
        """Safety net: events committed by another process, or whose request died between
        commit and publish, still go out within POLL_S."""
        while True:
            await asyncio.sleep(POLL_S)
            for rid in {c for c in self._staff} | {t for t in self._tablets}:
                try:
                    await self.publish_pending(rid)
                except Exception:  # noqa: BLE001 – keep going; retried next round
                    log.exception("publishing failed", extra={"restaurant_id": rid})
            try:
                await self._maybe_prune()
            except Exception:  # noqa: BLE001
                log.exception("pruning the event log failed")

    async def _maybe_prune(self) -> None:
        now = asyncio.get_running_loop().time()
        if self.session_factory is None or now - self._last_prune < PRUNE_EVERY_S:
            return
        self._last_prune = now
        cutoff = datetime.now(timezone.utc) - timedelta(hours=settings.EVENT_RETENTION_HOURS)
        async with self.session_factory() as db:
            with system_scope():
                await db.execute(delete(Event).where(Event.created_at < cutoff))
                await db.commit()


def envelope(evt: Event) -> dict:
    message = {**evt.payload, "seq": evt.seq, "restaurant_id": evt.restaurant_id}
    if evt.branch_id:
        message.setdefault("branch_id", evt.branch_id)
    created = evt.created_at if evt.created_at.tzinfo else evt.created_at.replace(tzinfo=timezone.utc)
    message["ts"] = created.isoformat()
    return message


manager = ConnectionManager()


# --------------------------------------------------------------------------- endpoint
async def _authenticate(
    ws: WebSocket, token: str | None, slug: str | None, table: int | None, key: str | None
) -> Subscriber | None:
    # Use the app's DB dependency (overridable in tests) only for the handshake,
    # so idle sockets don't each hold a pooled connection.
    factory = ws.app.dependency_overrides.get(get_db, get_db)
    gen = factory()
    db = await gen.__anext__()
    try:
        if token:
            payload = decode_token(token)
            if not payload or payload.get("type") not in ("access", "device"):
                return None
            restaurant = await db.get(Restaurant, payload.get("rid") or "")
            if restaurant is None or restaurant.slug != payload.get("rs"):
                return None
            await tenant_context_for(db, restaurant)
            if payload["type"] == "device":
                device = await db.get(Device, payload.get("did") or "")
                if device is None or device.revoked_at is not None or device.kind != DeviceKind.KITCHEN:
                    return None
                return Subscriber(
                    restaurant_id=restaurant.id,
                    kind="staff",
                    role=Role.KITCHEN,
                    branch_ids=frozenset({device.branch_id}),
                )
            user = await db.get(User, payload.get("sub") or "")
            if user is None or not user.active:
                return None
            membership = (
                await db.execute(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True)))
            ).scalar_one_or_none()
            if membership is None or membership.role not in STAFF_ROLES:
                return None
            return Subscriber(
                restaurant_id=restaurant.id,
                kind="staff",
                role=membership.role,
                branch_ids=frozenset(membership.branch_ids or ()),
            )
        if table is not None and key:
            restaurant = (
                await db.execute(select(Restaurant).where(Restaurant.slug == (slug or settings.LEGACY_TENANT_SLUG)))
            ).scalar_one_or_none()
            if restaurant is None or restaurant.status == RestaurantStatus.SUSPENDED:
                return None
            await tenant_context_for(db, restaurant)
            row = (await db.execute(select(Table).where(Table.number == table))).scalar_one_or_none()
            if row is None or not hmac.compare_digest(row.device_key, key):
                return None
            return Subscriber(restaurant_id=restaurant.id, kind="table", table_id=row.id, branch_id=row.branch_id)
        return None
    finally:
        await gen.aclose()


async def _catch_up(ws: WebSocket, sub: Subscriber, last_seq: int | None) -> tuple[int, list[dict], bool]:
    """Latest seq, the events after *last_seq* this subscriber may see, and whether too many were missed."""
    factory = ws.app.dependency_overrides.get(get_db, get_db)
    gen = factory()
    db = await gen.__anext__()
    try:
        with system_scope():
            latest = (
                await db.execute(select(Restaurant.event_seq).where(Restaurant.id == sub.restaurant_id))
            ).scalar_one()
            if last_seq is None or last_seq >= latest:
                return latest, [], False
            limit = settings.EVENT_REPLAY_LIMIT
            rows = (
                (
                    await db.execute(
                        select(Event)
                        .where(Event.restaurant_id == sub.restaurant_id, Event.seq > last_seq, Event.seq <= latest)
                        .order_by(Event.seq)
                        .limit(limit + 1)
                    )
                )
                .scalars()
                .all()
            )
        # Fewer rows than the gap: the oldest were pruned – the screen must reload
        if len(rows) > limit or (rows and rows[0].seq != last_seq + 1) or not rows:
            return latest, [], True
        return latest, [m for m in map(envelope, rows) if should_receive(sub, m)], False
    finally:
        await gen.aclose()


@router.websocket("/orders")
async def orders_ws(
    websocket: WebSocket,
    token: str | None = Query(default=None),
    slug: str | None = Query(default=None),
    table: int | None = Query(default=None),
    key: str | None = Query(default=None),
    last_seq: int | None = Query(default=None, ge=0),
):
    sub = await _authenticate(websocket, token, slug, table, key)
    if sub is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    conn = Conn(websocket, sub)
    # Join the groups first, then read the log: nothing committed in between can be missed,
    # and anything that arrives both ways is sent once (writer skips seq <= sent_seq).
    # The log is read before the handshake completes, so a client that hangs up at once
    # never interrupts a database read.
    manager.register(conn)
    extra = {"restaurant_id": sub.restaurant_id, "kind": sub.kind, "role": sub.role, "table_id": sub.table_id}
    writer: asyncio.Task | None = None
    try:
        latest, replay, resync = await _catch_up(websocket, sub, last_seq)
        await websocket.accept()
        await websocket.send_json({"event": "hello", "seq": latest, "restaurant_id": sub.restaurant_id})
        if resync:
            await websocket.send_json({"event": "resync_required", "seq": latest})
        for message in replay:
            await websocket.send_json(message)
        conn.sent_seq = latest
        log.info("ws connected", extra={**extra, "last_seq": last_seq, "replayed": len(replay), "resync": resync})
        writer = asyncio.create_task(manager.writer(conn))
        reader = asyncio.create_task(_read(websocket, conn))
        await asyncio.wait({writer, reader}, return_when=asyncio.FIRST_COMPLETED)
        for task in (writer, reader):
            task.cancel()
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001 – a broken socket must never take the server down
        log.exception("ws error", extra=extra)
    finally:
        manager.unregister(conn)
        log.info("ws disconnected", extra=extra)
        try:
            await websocket.close()
        except Exception:  # noqa: BLE001 – already closed
            pass


async def _read(websocket: WebSocket, conn: Conn) -> None:
    """Heartbeat: any text from the client is answered with a pong (through the writer, in order)."""
    try:
        while True:
            await websocket.receive_text()
            manager.enqueue(conn, {"event": "pong"})
    except (WebSocketDisconnect, RuntimeError):
        return
