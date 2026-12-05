"""WebSocket security and fan-out: who may connect, and who receives which events."""

import asyncio

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api.ws import ConnectionManager, Subscriber, should_receive
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.table import Table
from app.models.user import User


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
    customer = create_access_token({"sub": "u-c", "role": "customer"})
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
    staff = create_access_token({"sub": "u-k", "role": "kitchen"})
    with _connect(f"/ws/orders?token={staff}"):
        pass
    with _connect("/ws/orders?table=1&key=key-one"):
        pass


def test_tablet_only_sees_its_own_table():
    table1 = Subscriber(kind="table", table_id="t-1")
    staff = Subscriber(kind="staff")
    other = {"event": "order_created", "table_id": "t-2", "order": {"table_id": "t-2"}}
    mine = {"event": "order_status_changed", "order": {"table_id": "t-1"}}
    request = {"event": "service_request", "request": {"table_id": "t-1"}}
    assert not should_receive(table1, other)
    assert should_receive(table1, mine)
    assert should_receive(table1, request)
    assert should_receive(table1, {"event": "menu_changed", "item_id": "x"})
    assert not should_receive(table1, {"event": "staff_changed"})
    assert all(should_receive(staff, e) for e in (other, mine, request, {"event": "staff_changed"}))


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
        await mgr.connect(ws, Subscriber(kind="staff"))
    await mgr.broadcast({"event": "order_created"})
    assert good.sent == [{"event": "order_created"}]
    assert len(mgr._connections) == 1  # dead and slow clients dropped, they resync on reconnect
    mgr.disconnect(dead)  # second removal is harmless
