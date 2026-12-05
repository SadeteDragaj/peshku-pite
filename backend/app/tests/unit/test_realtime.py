"""Phase 3 reliability: idempotent orders, the ordered event log, groups, replay on reconnect.

The rule under test: during a busy evening no order is lost or created twice, and every
screen sees every change it may see exactly once, in order — also across reconnects.
"""

import asyncio
import contextlib
import json
import logging
import random
from datetime import datetime, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from starlette.testclient import TestClient

from app.api.ws import ROUTES, Conn, ConnectionManager, Subscriber, manager, should_receive
from app.core.config import settings
from app.core.logging import ContextFilter, JsonFormatter
from app.core.tenant import system_scope
from app.main import app
from app.models.event import Event
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order
from app.models.table import Table
from app.models.tenant import Restaurant
from app.models.user import User
from app.tests.conftest import TEST_DATABASE_URL, async_session_test, auth_for, token_for

KEY = "tablet-key-7"
KITCHEN = auth_for("u-kitchen", "kitchen")
WAITER = auth_for("u-waiter", "waiter")
ITEMS = [{"menu_item_id": "m-fish", "quantity": 1}]


@pytest.fixture
async def place(db_session):
    db_session.add_all(
        [
            User(id="u-kitchen", email="k@x.com", hashed_password="x", role="kitchen"),
            User(id="u-waiter", email="w@x.com", hashed_password="x", role="waiter"),
            Table(id="t7", number=7, seats=4, device_key=KEY, session_id="s-1"),
            Table(id="t8", number=8, seats=4, device_key="tablet-key-8", session_id="s-2"),
            MenuCategory(id="c-fish", name="Peshku"),
        ]
    )
    await db_session.flush()
    db_session.add(MenuItem(id="m-fish", category_id="c-fish", name="Levrek", price=9.5))
    await db_session.commit()


@contextlib.asynccontextmanager
async def system_db():
    """A session that sees every restaurant's rows (to check what really is in the database)."""
    async with async_session_test() as db:
        with system_scope():
            yield db


def _guest(key: str = KEY, idem: str | None = None) -> dict:
    h = {"X-Table-Key": key}
    if idem:
        h["Idempotency-Key"] = idem
    return h


async def _orders() -> list[Order]:
    async with system_db() as db:
        return list((await db.execute(select(Order).order_by(Order.created_at))).scalars().all())


async def _events() -> list[Event]:
    async with system_db() as db:
        return list((await db.execute(select(Event).order_by(Event.seq))).scalars().all())


class FakeWs:
    def __init__(self, fail=False, slow=False):
        self.sent, self.fail, self.slow = [], fail, slow

    async def send_json(self, msg):
        if self.slow:
            await asyncio.sleep(60)
        if self.fail:
            raise RuntimeError("gone")
        self.sent.append(msg)


def _listen(sub: Subscriber) -> Conn:
    conn = Conn(FakeWs(), sub)
    manager.register(conn)
    return conn


def _drain(conn: Conn) -> list[dict]:
    out = []
    while not conn.queue.empty():
        out.append(conn.queue.get_nowait())
    return out


# Concurrency needs real transactions: in-memory SQLite shares one connection between requests
needs_postgres = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="concurrent transactions need Postgres (TEST_DATABASE_URL)"
)


# --------------------------------------------------------------------------- idempotency
@pytest.mark.asyncio
async def test_same_idempotency_key_creates_one_order(client: AsyncClient, place):
    first = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-0001-aa"))
    again = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-0001-aa"))
    assert first.status_code == 201 and "Idempotent-Replayed" not in first.headers
    assert again.status_code == 200 and again.headers["Idempotent-Replayed"] == "true"
    assert again.json()["id"] == first.json()["id"]
    assert len(await _orders()) == 1
    assert [e.type for e in await _events()] == ["order_created"]  # the kitchen hears of it once


@needs_postgres
@pytest.mark.asyncio
async def test_concurrent_duplicates_create_one_order(client: AsyncClient, place):
    # The tablet's retry fires while the first attempt is still in flight
    results = await asyncio.gather(
        *(
            client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-race-01"))
            for _ in range(5)
        )
    )
    assert sorted(r.status_code for r in results) == [200, 200, 200, 200, 201]
    assert len({r.json()["id"] for r in results}) == 1
    assert len(await _orders()) == 1
    assert len(await _events()) == 1


@pytest.mark.asyncio
async def test_staff_orders_are_idempotent_too(client: AsyncClient, place):
    body = {"table_id": "t7", "items": ITEMS}
    h = {**WAITER, "Idempotency-Key": "waiter-tap-1"}
    a = await client.post("/api/orders/", json=body, headers=h)
    b = await client.post("/api/orders/", json=body, headers=h)
    assert (a.status_code, b.status_code) == (201, 200)
    assert a.json()["id"] == b.json()["id"]


@pytest.mark.asyncio
async def test_key_reused_for_another_table_is_refused(client: AsyncClient, place):
    await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-shared-1"))
    other = await client.post(
        "/api/guest/tables/8/orders", json={"items": ITEMS}, headers=_guest("tablet-key-8", "ord-shared-1")
    )
    assert other.status_code == 409
    assert len(await _orders()) == 1


@pytest.mark.parametrize("bad", ["short", "has space in it", "x" * 65, "slash/in-key"])
@pytest.mark.asyncio
async def test_malformed_keys_are_rejected(client: AsyncClient, place, bad):
    res = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem=bad))
    assert res.status_code == 400
    assert await _orders() == []


@pytest.mark.asyncio
async def test_pausing_does_not_lose_an_order_that_already_went_through(client: AsyncClient, place, db_session):
    sent = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-pause-1"))
    await db_session.execute(update(Table).where(Table.id == "t7").values(ordering_paused=True))
    await db_session.commit()
    # The tablet never saw the answer and retries: it gets the order, not "paused"
    retry = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-pause-1"))
    assert retry.status_code == 200 and retry.json()["id"] == sent.json()["id"]
    new = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem="ord-pause-2"))
    assert new.status_code == 409


@pytest.mark.asyncio
async def test_repeated_status_update_is_a_no_op(client: AsyncClient, place):
    order = (await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest())).json()
    for _ in range(3):
        res = await client.patch(f"/api/orders/{order['id']}/status", json={"status": "preparing"}, headers=KITCHEN)
        assert res.status_code == 200
    assert [e.type for e in await _events()] == ["order_created", "order_status_changed"]


# --------------------------------------------------------------------------- the event log
@pytest.mark.asyncio
async def test_seq_is_gapless_and_in_commit_order(client: AsyncClient, place):
    for i in range(6):
        await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem=f"ord-seq-{i:04}"))
    events = await _events()
    assert [e.seq for e in events] == list(range(1, 7))
    async with system_db() as db:
        assert (await db.get(Restaurant, "rest-a")).event_seq == 6


@pytest.mark.asyncio
async def test_failed_request_logs_no_event(client: AsyncClient, place, db_session):
    await db_session.execute(update(MenuItem).where(MenuItem.id == "m-fish").values(available=False))
    await db_session.commit()
    res = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest())
    assert res.status_code >= 400
    assert await _events() == []
    async with system_db() as db:
        assert (await db.get(Restaurant, "rest-a")).event_seq == 0


@pytest.mark.asyncio
async def test_live_screens_get_each_event_once_in_order(client: AsyncClient, place):
    kitchen = _listen(Subscriber("rest-a", "staff", role="kitchen"))
    tablet7 = _listen(Subscriber("rest-a", "table", table_id="t7", branch_id="branch-a"))
    tablet8 = _listen(Subscriber("rest-a", "table", table_id="t8", branch_id="branch-a"))
    order = (await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest())).json()
    for s in ("preparing", "ready"):
        await client.patch(f"/api/orders/{order['id']}/status", json={"status": s}, headers=KITCHEN)
    got = _drain(kitchen)
    assert [(m["seq"], m["event"]) for m in got] == [
        (1, "order_created"),
        (2, "order_status_changed"),
        (3, "order_status_changed"),
    ]
    assert all(m["restaurant_id"] == "rest-a" and m["ts"] for m in got)
    assert [m["seq"] for m in _drain(tablet7)] == [1, 2, 3]
    assert _drain(tablet8) == []  # another table's order is none of its business


@pytest.mark.asyncio
async def test_poller_publishes_what_a_dying_request_did_not(client: AsyncClient, place, monkeypatch):
    kitchen = _listen(Subscriber("rest-a", "staff", role="kitchen"))

    async def crash(_rid):
        raise ConnectionError("process killed between commit and publish")

    monkeypatch.setattr(manager, "publish_pending", crash)
    res = await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest())
    assert res.status_code == 201  # committed is committed
    assert _drain(kitchen) == []
    monkeypatch.undo()
    await manager.publish_pending("rest-a")  # what the 2-second poller does
    assert [m["event"] for m in _drain(kitchen)] == ["order_created"]
    await manager.publish_pending("rest-a")  # and never twice
    assert _drain(kitchen) == []


@pytest.mark.asyncio
async def test_a_restaurant_created_after_startup_is_published_too(client: AsyncClient, place):
    # Another server process committed it; this one never saw a notify for the restaurant
    kitchen = _listen(Subscriber("rest-a", "staff", role="kitchen"))
    await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest())
    _drain(kitchen)
    manager._cursor.clear()
    await client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest())  # notify re-seeds
    assert [m["seq"] for m in _drain(kitchen)] == [2]
    manager._cursor.clear()
    manager._started_at = datetime.now(timezone.utc)  # this process started after seq 2
    async with system_db() as db:  # what another process would have logged meanwhile
        db.add(Event(restaurant_id="rest-a", seq=3, type="menu_changed", payload={"event": "menu_changed"}))
        await db.execute(update(Restaurant).where(Restaurant.id == "rest-a").values(event_seq=3))
        await db.commit()
    await manager.publish_pending("rest-a")  # the poller
    assert [m["seq"] for m in _drain(kitchen)] == [3]


# --------------------------------------------------------------------------- groups
def test_groups_deliver_exactly_what_should_receive_says():
    rnd = random.Random(7)
    mgr = ConnectionManager()
    subs = []
    for rid in ("rest-a", "rest-b"):
        for role in ("owner", "manager", "waiter", "kitchen", None):
            for branches in (frozenset(), frozenset({"b1"}), frozenset({"b1", "b2"})):
                subs.append(Subscriber(rid, "staff", role=role, branch_ids=branches))
        for table in ("t1", "t2", "t3"):
            for branch in ("b1", "b2"):
                subs.append(Subscriber(rid, "table", table_id=table, branch_id=branch))
    conns = {Conn(FakeWs(), s) for s in subs}
    for c in conns:
        mgr.register(c)
    for _ in range(2000):
        msg = {"event": rnd.choice([*ROUTES, "something_new"]), "restaurant_id": rnd.choice(["rest-a", "rest-b", None])}
        if rnd.random() < 0.7:
            msg["branch_id"] = rnd.choice(["b1", "b2", "b3"])
        shape = rnd.random()
        table = rnd.choice(["t1", "t2", "t9"])
        if shape < 0.3:
            msg["table_id"] = table
        elif shape < 0.6:
            msg["order"] = {"table_id": table}
        elif shape < 0.75:
            msg["request"] = {"table_id": table}
        expected = {c for c in conns if should_receive(c.sub, msg)}
        assert mgr.recipients(msg) == expected, msg


def test_unregister_leaves_no_trace():
    mgr = ConnectionManager()
    conns = [Conn(FakeWs(), Subscriber("rest-a", "staff", role="waiter", branch_ids=frozenset({"b1", "b2"})))]
    conns.append(Conn(FakeWs(), Subscriber("rest-a", "table", table_id="t1")))
    for c in conns:
        mgr.register(c)
    assert mgr.connections() == 2
    for c in conns:
        mgr.unregister(c)
        mgr.unregister(c)  # twice is harmless
    assert mgr.connections() == 0


# --------------------------------------------------------------------------- writer
@pytest.mark.asyncio
async def test_dead_or_slow_screens_do_not_hold_up_the_others(monkeypatch):
    monkeypatch.setattr("app.api.ws.SEND_TIMEOUT_S", 0.05)
    mgr = ConnectionManager()
    good, dead, slow = (
        Conn(FakeWs(**kw), Subscriber("rest-a", "staff")) for kw in ({}, {"fail": True}, {"slow": True})
    )
    for c in (good, dead, slow):
        mgr.register(c)
    writers = [asyncio.create_task(mgr.writer(c)) for c in (good, dead, slow)]
    for seq in (1, 2):
        mgr.dispatch({"event": "order_created", "restaurant_id": "rest-a", "seq": seq})
    await asyncio.wait_for(asyncio.gather(writers[1], writers[2]), 1)  # both gave up
    await asyncio.sleep(0)
    assert [m["seq"] for m in good.ws.sent] == [1, 2]
    writers[0].cancel()


@pytest.mark.asyncio
async def test_writer_skips_what_the_replay_already_sent():
    mgr = ConnectionManager()
    conn = Conn(FakeWs(), Subscriber("rest-a", "staff"))
    conn.sent_seq = 2
    for seq in (1, 2, 3, 3, 4):
        mgr.enqueue(conn, {"event": "order_created", "seq": seq})
    mgr.enqueue(conn, {"event": "pong"})  # unnumbered messages always go out
    task = asyncio.create_task(mgr.writer(conn))
    await asyncio.sleep(0.01)
    task.cancel()
    assert [m.get("seq") for m in conn.ws.sent] == [3, 4, None]


@pytest.mark.asyncio
async def test_a_screen_too_far_behind_is_dropped_not_the_server(monkeypatch):
    monkeypatch.setattr("app.api.ws.QUEUE_MAX", 3)
    mgr = ConnectionManager()
    conn = Conn(FakeWs(), Subscriber("rest-a", "staff"))
    mgr.register(conn)
    for seq in range(1, 10):
        mgr.dispatch({"event": "order_created", "restaurant_id": "rest-a", "seq": seq})
    assert conn.dropped
    await asyncio.wait_for(mgr.writer(conn), 1)  # returns: the socket closes, the screen replays


# --------------------------------------------------------------------------- WebSocket protocol
def _ws(url: str):
    return TestClient(app).websocket_connect(url)


async def _place_orders(client: AsyncClient, n: int, prefix: str) -> list[str]:
    ids = []
    for i in range(n):
        res = await client.post(
            "/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem=f"{prefix}-{i:04}")
        )
        assert res.status_code == 201
        ids.append(res.json()["id"])
    return ids


@pytest.mark.asyncio
async def test_hello_carries_the_latest_seq(client: AsyncClient, place):
    await _place_orders(client, 2, "hello")
    with _ws(f"/ws/orders?token={token_for('u-kitchen', 'kitchen')}") as ws:
        assert ws.receive_json() == {"event": "hello", "seq": 2, "restaurant_id": "rest-a"}
        ws.send_text("ping")
        assert ws.receive_json() == {"event": "pong"}


@pytest.mark.asyncio
async def test_kitchen_reconnect_gets_every_missed_event_once_in_order(client: AsyncClient, place):
    token = token_for("u-kitchen", "kitchen")
    first = await _place_orders(client, 1, "before")
    with _ws(f"/ws/orders?token={token}") as ws:
        last_seq = ws.receive_json()["seq"]
    assert last_seq == 1
    # Kitchen Wi-Fi drops; the evening goes on
    missed = await _place_orders(client, 3, "during")
    await client.patch(f"/api/orders/{first[0]}/status", json={"status": "preparing"}, headers=KITCHEN)
    with _ws(f"/ws/orders?token={token}&last_seq={last_seq}") as ws:
        hello = ws.receive_json()
        replay = [ws.receive_json() for _ in range(4)]
        ws.send_text("ping")
        assert ws.receive_json() == {"event": "pong"}  # nothing else was queued: no duplicates
    assert hello["seq"] == 5
    assert [m["seq"] for m in replay] == [2, 3, 4, 5]
    assert [m["order"]["id"] for m in replay[:3]] == missed
    assert replay[3]["event"] == "order_status_changed" and replay[3]["order"]["id"] == first[0]


@pytest.mark.asyncio
async def test_tablet_replay_only_contains_its_own_table(client: AsyncClient, place):
    await _place_orders(client, 1, "t7-order")
    await client.post(
        "/api/guest/tables/8/orders", json={"items": ITEMS}, headers=_guest("tablet-key-8", "t8-order-0001")
    )
    with _ws(f"/ws/orders?table=7&key={KEY}&last_seq=0") as ws:
        assert ws.receive_json()["seq"] == 2
        mine = ws.receive_json()
        ws.send_text("ping")
        assert ws.receive_json() == {"event": "pong"}
    assert mine["seq"] == 1 and mine["order"]["table_id"] == "t7"


@pytest.mark.asyncio
async def test_too_far_behind_or_pruned_means_resync(client: AsyncClient, place, monkeypatch):
    token = token_for("u-kitchen", "kitchen")
    await _place_orders(client, 4, "resync")
    monkeypatch.setattr(settings, "EVENT_REPLAY_LIMIT", 2)
    with _ws(f"/ws/orders?token={token}&last_seq=0") as ws:
        assert ws.receive_json()["seq"] == 4
        assert ws.receive_json() == {"event": "resync_required", "seq": 4}
    monkeypatch.setattr(settings, "EVENT_REPLAY_LIMIT", 500)
    async with system_db() as db:
        await db.execute(Event.__table__.delete().where(Event.seq <= 2))  # pruned
        await db.commit()
    with _ws(f"/ws/orders?token={token}&last_seq=1") as ws:
        ws.receive_json()
        assert ws.receive_json()["event"] == "resync_required"
    with _ws(f"/ws/orders?token={token}&last_seq=2") as ws:  # still within the log: fine
        ws.receive_json()
        assert [ws.receive_json()["seq"], ws.receive_json()["seq"]] == [3, 4]


@pytest.mark.asyncio
async def test_last_seq_ahead_of_the_server_is_just_live(client: AsyncClient, place):
    # e.g. a database restored from backup: the screen must not wait for events forever
    with _ws(f"/ws/orders?token={token_for('u-kitchen', 'kitchen')}&last_seq=99") as ws:
        assert ws.receive_json()["seq"] == 0
        ws.send_text("ping")
        assert ws.receive_json() == {"event": "pong"}


# --------------------------------------------------------------------------- logging
def test_log_lines_carry_the_restaurant_and_branch():
    from app.core.tenant import TenantContext, tenant_scope

    record = logging.LogRecord("tablio.orders", logging.INFO, __file__, 1, "order created", None, None)
    record.order_id = "o-1"
    ctx = TenantContext(restaurant_id="rest-a", slug="peshku-i-pite", timezone="UTC", default_branch_id="b-1")
    with tenant_scope(ctx):
        ContextFilter().filter(record)
    line = json.loads(JsonFormatter().format(record))
    assert line["msg"] == "order created"
    assert line["restaurant_id"] == "rest-a" and line["restaurant"] == "peshku-i-pite"
    assert line["branch_id"] == "b-1"
    assert line["order_id"] == "o-1"


@pytest.mark.asyncio
async def test_every_request_gets_a_request_id(client: AsyncClient, place):
    res = await client.get("/api/guest/menu")
    assert len(res.headers["X-Request-ID"]) >= 8
    echoed = await client.get("/api/guest/menu", headers={"X-Request-ID": "abc-123-def"})
    assert echoed.headers["X-Request-ID"] == "abc-123-def"


@needs_postgres
@pytest.mark.asyncio
async def test_inventory_never_goes_negative_under_concurrent_orders(client: AsyncClient, place):
    from app.models.inventory import InventoryItem, MenuItemIngredient
    from app.tests.conftest import TENANT_A

    async with async_session_test() as db:
        db.info["tenant"] = TENANT_A
        db.add(InventoryItem(id="inv-fish", name="Levrek", unit="pcs", quantity_on_hand=3))
        await db.flush()
        db.add(MenuItemIngredient(menu_item_id="m-fish", inventory_item_id="inv-fish", quantity_needed=1))
        await db.commit()
    results = await asyncio.gather(
        *(
            client.post("/api/guest/tables/7/orders", json={"items": ITEMS}, headers=_guest(idem=f"inv-race-{i:03}"))
            for i in range(6)
        )
    )
    assert sorted(r.status_code for r in results) == [201, 201, 201, 400, 400, 400]
    async with system_db() as db:
        qty = (await db.execute(select(InventoryItem.quantity_on_hand))).scalar_one()
        assert qty == 0
        assert (await db.execute(select(func.count()).select_from(Order))).scalar_one() == 3
        assert len(await _events()) == 3  # refused orders leave no event behind
