"""WebSocket security and fan-out: who may connect, and who receives which events."""

import asyncio

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api.ws import ConnectionManager, Subscriber, should_receive
from app.core.security import hash_password
from app.core.tenant import tenant_scope
from app.main import app
from app.models.table import Table
from app.models.user import User
from app.tests.conftest import TENANT_A, token_for


async def _seed(db):
    db.add_all(
        [
            User(id="u-k", email="k@x.com", hashed_password=hash_password("x" * 8), role="kitchen"),
            User(id="u-c", email="c@x.com", hashed_password=hash_password("x" * 8), role="customer"),
            Table(id="t-1", number=1, device_key="key-one"),
            Table(id="t-2", number=2, device_key="key-two"),
        ]
    )
    await db.commit()


def _connect(url: str):
    return TestClient(app).websocket_connect(url)


@pytest.mark.asyncio
async def test_rejects_anonymous_customer_and_bad_keys(db_session):
    await _seed(db_session)
    customer = token_for("u-c", "customer")
    for url in (
        "/ws/orders",
        f"/ws/orders?token={customer}",
        "/ws/orders?token=garbage",
        "/ws/orders?table=1&key=wrong",
        "/ws/orders?table=99&key=key-one",
    ):
        with pytest.raises(WebSocketDisconnect):
            with _connect(url) as ws:
                ws.receive_text()


@pytest.mark.asyncio
async def test_accepts_staff_and_table(db_session):
    await _seed(db_session)
    staff = token_for("u-k", "kitchen")
    with _connect(f"/ws/orders?token={staff}"):
        pass
    with _connect("/ws/orders?table=1&key=key-one"):
        pass


def test_tablet_only_sees_its_own_table():
    table1 = Subscriber(restaurant_id="rest-a", kind="table", table_id="t-1")
    staff = Subscriber(restaurant_id="rest-a", kind="staff")
    a = {"restaurant_id": "rest-a"}
    other = {**a, "event": "order_created", "table_id": "t-2", "order": {"table_id": "t-2"}}
    mine = {**a, "event": "order_status_changed", "order": {"table_id": "t-1"}}
    request = {**a, "event": "service_request", "request": {"table_id": "t-1"}}
    assert not should_receive(table1, other)
    assert should_receive(table1, mine)
    assert should_receive(table1, request)
    assert should_receive(table1, {**a, "event": "menu_changed", "item_id": "x"})
    assert not should_receive(table1, {**a, "event": "staff_changed"})
    assert all(should_receive(staff, e) for e in (other, mine, request, {**a, "event": "staff_changed"}))


def test_nobody_sees_another_restaurants_events():
    for sub in (
        Subscriber(restaurant_id="rest-b", kind="staff"),
        Subscriber(restaurant_id="rest-b", kind="table", table_id="t-1"),
    ):
        for evt in ("order_created", "menu_changed", "staff_changed"):
            assert not should_receive(sub, {"restaurant_id": "rest-a", "event": evt, "table_id": "t-1"})
        assert not should_receive(sub, {"event": "order_created"})  # unstamped = nobody


class _FakeWs:
    def __init__(self, fail=False, slow=False):
        self.sent, self.fail, self.slow = [], fail, slow

    async def accept(self):
        pass

    async def send_json(self, msg):
        if self.slow:
            await asyncio.sleep(60)
        if self.fail:
            raise RuntimeError("gone")
        self.sent.append(msg)


@pytest.mark.asyncio
async def test_broadcast_survives_dead_and_slow_clients(monkeypatch):
    monkeypatch.setattr("app.api.ws.SEND_TIMEOUT_S", 0.05)
    mgr = ConnectionManager()
    good, dead, slow = _FakeWs(), _FakeWs(fail=True), _FakeWs(slow=True)
    for ws in (good, dead, slow):
        await mgr.connect(ws, Subscriber(restaurant_id="rest-a", kind="staff"))
    with tenant_scope(TENANT_A):
        await mgr.broadcast({"event": "order_created"})
    assert good.sent == [{"event": "order_created", "restaurant_id": "rest-a"}]
    assert len(mgr._connections) == 1  # dead and slow clients dropped, they resync on reconnect
    mgr.disconnect(dead)  # second removal is harmless


@pytest.mark.asyncio
async def test_broadcast_is_stamped_with_the_current_restaurant():
    mgr = ConnectionManager()
    mine, theirs = _FakeWs(), _FakeWs()
    await mgr.connect(mine, Subscriber(restaurant_id="rest-a", kind="staff"))
    await mgr.connect(theirs, Subscriber(restaurant_id="rest-b", kind="staff"))
    with tenant_scope(TENANT_A):
        await mgr.broadcast({"event": "order_created", "restaurant_id": "rest-b"})  # can't be spoofed
    await mgr.broadcast({"event": "order_created"})  # no restaurant in context: dropped
    assert mine.sent == [{"event": "order_created", "restaurant_id": "rest-a"}]
    assert theirs.sent == []
