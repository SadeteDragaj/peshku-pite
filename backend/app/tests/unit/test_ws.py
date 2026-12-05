"""WebSocket security and fan-out: who may connect, and who receives which events."""

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api.ws import Subscriber, should_receive
from app.core.security import hash_password
from app.main import app
from app.models.table import Table
from app.models.user import User
from app.tests.conftest import token_for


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


def test_events_are_stamped_from_the_log_not_the_payload():
    """The restaurant on a delivered event comes from its log row; a payload can't spoof it."""
    from datetime import datetime, timezone

    from app.api.ws import envelope
    from app.models.event import Event

    evt = Event(
        restaurant_id="rest-a",
        seq=7,
        type="order_created",
        payload={"event": "order_created", "restaurant_id": "rest-b"},
        created_at=datetime.now(timezone.utc),
    )
    msg = envelope(evt)
    assert msg["restaurant_id"] == "rest-a" and msg["seq"] == 7
    assert not should_receive(Subscriber(restaurant_id="rest-b", kind="staff"), msg)
