"""Phase 5 – the live floor and the waiter's actions: table states, "on my way", "got it",
serve, move / merge, close with payment, the guest's basket and staff on shift."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.api.ws import Conn, Subscriber, manager
from app.core.tenant import system_scope
from app.models.menu import MenuCategory, MenuItem
from app.models.service import TabClosure
from app.models.table import Table
from app.models.user import User
from app.tests.conftest import async_session_test, auth_for
from app.tests.unit.test_realtime import FakeWs

OWNER = auth_for("u-owner", "owner")
ANA = auth_for("u-ana", "waiter")
DRITON = auth_for("u-driton", "waiter")
KITCHEN = auth_for("u-kitchen", "kitchen")
KEY7, KEY8 = {"X-Table-Key": "k7"}, {"X-Table-Key": "k8"}


@pytest.fixture
async def place(db_session):
    db_session.add_all(
        [
            User(id="u-owner", email="o@x.com", hashed_password="x", role="owner", full_name="Vesa Gashi"),
            User(id="u-ana", email="a@x.com", hashed_password="x", role="waiter", full_name="Ana Berisha"),
            User(id="u-driton", email="d@x.com", hashed_password="x", role="waiter", full_name="Driton Morina"),
            User(id="u-kitchen", email="k@x.com", hashed_password="x", role="kitchen"),
            MenuCategory(id="c", name="Zgara"),
        ]
    )
    await db_session.flush()
    db_session.add_all(
        [
            Table(id="t7", number=7, seats=4, device_key="k7", session_id="s7", assigned_waiter_id="u-ana"),
            Table(id="t8", number=8, seats=2, device_key="k8", session_id="s8", assigned_waiter_id="u-driton"),
            Table(id="t9", number=9, seats=6, device_key="k9", session_id="s9"),
            MenuItem(id="m-1", category_id="c", name="Qebapa", price=6.0),
            MenuItem(id="m-2", category_id="c", name="Limonadë", price=2.5),
        ]
    )
    await db_session.commit()


async def _guest_order(client: AsyncClient, key=KEY7, number=7, item="m-1", qty=1) -> dict:
    res = await client.post(
        f"/api/guest/tables/{number}/orders", json={"items": [{"menu_item_id": item, "quantity": qty}]}, headers=key
    )
    assert res.status_code == 201, res.text
    return res.json()


async def _to(client: AsyncClient, oid: str, *steps: str) -> None:
    for step in steps:
        who = ANA if step == "served" else KITCHEN
        assert (await client.patch(f"/api/orders/{oid}/status", json={"status": step}, headers=who)).status_code == 200


async def _floor(client: AsyncClient, who=ANA) -> dict[int, dict]:
    res = await client.get("/api/waiter/floor", headers=who)
    assert res.status_code == 200, res.text
    return {t["number"]: t for t in res.json()}


def _drain(conn: Conn) -> list[str]:
    out = []
    while not conn.queue.empty():
        out.append(conn.queue.get_nowait()["event"])
    return out


# --------------------------------------------------------------------------- states
@pytest.mark.asyncio
async def test_a_table_shows_its_most_urgent_state(client: AsyncClient, place):
    assert (await _floor(client))[7]["state"] == "free"
    # A guest fills the basket on the tablet
    assert (await client.post("/api/guest/tables/7/activity", json={"basket": 2}, headers=KEY7)).status_code == 204
    assert (await _floor(client))[7]["state"] == "ordering"
    o = await _guest_order(client)
    t7 = (await _floor(client))[7]
    assert t7["state"] == "waiting" and t7["total"] == 6.0 and t7["seated_at"]
    assert t7["waiter_name"] == "Ana Berisha" and t7["waiter_initials"] == "AB"
    await _to(client, o["id"], "preparing", "ready")
    assert (await _floor(client))[7]["state"] == "ready"
    # A bill request outranks ready food, a waiter call outranks both
    await client.post("/api/guest/tables/7/requests", json={"kind": "bill", "payment_method": "card"}, headers=KEY7)
    assert (await _floor(client))[7]["state"] == "bill"
    await client.post("/api/guest/tables/7/requests", json={"kind": "waiter"}, headers=KEY7)
    assert (await _floor(client))[7]["state"] == "calling"
    assert {r["kind"] for r in (await _floor(client))[7]["requests"]} == {"bill", "waiter"}


@pytest.mark.asyncio
async def test_served_and_walk_in_tables_are_seated(client: AsyncClient, place):
    o = await _guest_order(client)
    await _to(client, o["id"], "preparing", "ready", "served")
    assert (await _floor(client))[7]["state"] == "seated"
    assert (await client.post("/api/waiter/tables/t9/seat", headers=ANA)).status_code == 200
    assert (await _floor(client))[9]["state"] == "seated"
    assert (await client.get("/api/waiter/floor", headers=KITCHEN)).status_code == 403


@pytest.mark.asyncio
async def test_the_basket_signal_is_throttled_and_cleared(client: AsyncClient, place):
    waiter = Conn(FakeWs(), Subscriber("rest-a", "staff", role="waiter"))
    manager.register(waiter)
    await client.post("/api/guest/tables/7/activity", json={"basket": 1}, headers=KEY7)
    await client.post("/api/guest/tables/7/activity", json={"basket": 3}, headers=KEY7)  # within the minute
    assert _drain(waiter) == ["table_activity"]
    await client.post("/api/guest/tables/7/activity", json={"basket": 0}, headers=KEY7)
    assert _drain(waiter) == ["table_activity"]
    assert (await _floor(client))[7]["state"] == "free"
    assert (await client.post("/api/guest/tables/7/activity", json={"basket": 1}, headers=KEY8)).status_code == 401


# --------------------------------------------------------------------------- calls and pick-ups
@pytest.mark.asyncio
async def test_on_my_way_is_seen_by_every_waiter_and_the_first_one_keeps_it(client: AsyncClient, place):
    other = Conn(FakeWs(), Subscriber("rest-a", "staff", role="waiter"))
    manager.register(other)
    req = (await client.post("/api/guest/tables/7/requests", json={"kind": "waiter"}, headers=KEY7)).json()
    _drain(other)
    res = await client.post(f"/api/waiter/requests/{req['id']}/ack", headers=ANA)
    assert res.status_code == 200 and res.json()["acknowledged_by"] == "u-ana"
    assert _drain(other) == ["service_request_acknowledged"]
    res = await client.post(f"/api/waiter/requests/{req['id']}/ack", headers=DRITON)
    assert res.json()["acknowledged_by"] == "u-ana"
    assert (await _floor(client, DRITON))[7]["requests"][0]["acknowledged_name"] == "Ana Berisha"
    await client.post(f"/api/waiter/requests/{req['id']}/done", headers=ANA)
    assert (await client.post(f"/api/waiter/requests/{req['id']}/ack", headers=ANA)).status_code == 400


@pytest.mark.asyncio
async def test_got_it_marks_a_ready_order_and_undo_forgets_it(client: AsyncClient, place):
    o = await _guest_order(client)
    assert (await client.post(f"/api/waiter/orders/{o['id']}/pickup", headers=ANA)).status_code == 400  # not ready
    await _to(client, o["id"], "preparing", "ready")
    res = await client.post(f"/api/waiter/orders/{o['id']}/pickup", headers=ANA)
    assert res.json()["picked_up_by"] == "u-ana" and res.json()["picked_up_at"]
    res = await client.post(f"/api/orders/{o['id']}/undo", headers=KITCHEN)  # the kitchen takes it back
    assert res.json()["picked_up_by"] is None


@pytest.mark.asyncio
async def test_serve_marks_everything_ready_at_the_table(client: AsyncClient, place):
    a = await _guest_order(client)
    b = await _guest_order(client, item="m-2", qty=2)
    c = await _guest_order(client)
    await _to(client, a["id"], "preparing", "ready")
    await _to(client, b["id"], "preparing", "ready")
    await _to(client, c["id"], "preparing")
    assert (await client.post("/api/waiter/tables/t7/serve", headers=KITCHEN)).status_code == 403
    res = await client.post("/api/waiter/tables/t7/serve", headers=ANA)
    assert sorted(o["id"] for o in res.json()) == sorted([a["id"], b["id"]])
    assert all(o["status"] == "served" and o["served_at"] for o in res.json())
    assert (await _floor(client))[7]["state"] == "waiting"  # c is still cooking


# --------------------------------------------------------------------------- move / merge
@pytest.mark.asyncio
async def test_move_to_a_free_table_takes_the_tab_along(client: AsyncClient, place):
    o = await _guest_order(client)
    req = (
        await client.post("/api/guest/tables/7/requests", json={"kind": "bill", "payment_method": "cash"}, headers=KEY7)
    ).json()
    res = await client.post("/api/waiter/tables/t7/move", json={"to_table_id": "t9"}, headers=ANA)
    assert res.status_code == 200 and res.json() == {
        "from_table_id": "t7",
        "to_table_id": "t9",
        "merged": False,
        "orders_moved": 1,
    }
    floor = await _floor(client)
    assert floor[7]["state"] == "free" and floor[7]["total"] == 0
    assert floor[9]["total"] == 6.0 and floor[9]["requests"][0]["id"] == req["id"]
    assert floor[9]["waiter_id"] == "u-ana"  # an unassigned table goes with its waiter
    # The tablet at 7 starts fresh; the order now shows on 9's tablet
    assert (await client.get("/api/guest/tables/7/tab", headers=KEY7)).json()["orders"] == []
    tab9 = (await client.get("/api/guest/tables/9/tab", headers={"X-Table-Key": "k9"})).json()
    assert [x["id"] for x in tab9["orders"]] == [o["id"]]


@pytest.mark.asyncio
async def test_merge_into_a_table_with_guests_makes_one_tab(client: AsyncClient, place):
    await _guest_order(client)
    await _guest_order(client, key=KEY8, number=8, item="m-2", qty=2)
    res = await client.post("/api/waiter/tables/t8/move", json={"to_table_id": "t7"}, headers=ANA)
    assert res.json()["merged"] is True
    floor = await _floor(client)
    assert floor[7]["total"] == 11.0 and len(floor[7]["orders"]) == 2
    assert floor[7]["waiter_id"] == "u-ana"  # the table keeps its own waiter
    assert floor[8]["state"] == "free"
    bad = await client.post("/api/waiter/tables/t8/move", json={"to_table_id": "t7"}, headers=ANA)
    assert bad.status_code == 400  # nothing left at 8


# --------------------------------------------------------------------------- close
@pytest.mark.asyncio
async def test_close_records_the_payment_and_frees_the_table(client: AsyncClient, place):
    o = await _guest_order(client, qty=2)
    res = await client.post("/api/waiter/tables/t7/close", json={"payment_method": "card"}, headers=ANA)
    assert res.status_code == 400  # still in the kitchen
    await _to(client, o["id"], "preparing", "ready", "served")
    await client.post("/api/guest/tables/7/requests", json={"kind": "bill", "payment_method": "card"}, headers=KEY7)
    res = await client.post("/api/waiter/tables/t7/close", json={"payment_method": "card"}, headers=ANA)
    assert res.status_code == 200 and res.json()["total"] == 12.0
    async with async_session_test() as db:
        with system_scope():
            closure = (await db.execute(select(TabClosure))).scalar_one()
    assert (closure.total, closure.payment_method, closure.closed_by, closure.session_id) == (
        12.0,
        "card",
        "u-ana",
        "s7",
    )
    t7 = (await _floor(client))[7]
    assert t7["state"] == "free" and t7["requests"] == [] and t7["total"] == 0
    assert (await client.get("/api/guest/tables/7/tab", headers=KEY7)).json()["orders"] == []
    # Nobody there: closing just tidies up, no payment row
    assert (await client.post("/api/waiter/tables/t9/close", json={}, headers=ANA)).status_code == 200
    async with async_session_test() as db:
        with system_scope():
            assert len((await db.execute(select(TabClosure))).scalars().all()) == 1
    assert (
        await client.post("/api/waiter/tables/t7/close", json={"payment_method": "bitcoin"}, headers=ANA)
    ).status_code == 422


# --------------------------------------------------------------------------- staff
@pytest.mark.asyncio
async def test_a_staff_order_seats_the_table(client: AsyncClient, place):
    res = await client.post("/api/orders/", json={"table_id": "t9", "items": [{"menu_item_id": "m-2"}]}, headers=ANA)
    assert res.status_code == 201
    assert (await _floor(client))[9]["state"] == "waiting"


@pytest.mark.asyncio
async def test_staff_on_shift_is_tracked_at_most_once_a_minute(client: AsyncClient, place):
    await client.get("/api/waiter/floor", headers=ANA)
    async with async_session_test() as db:
        with system_scope():
            seen = (await db.execute(select(User.last_seen_at).where(User.id == "u-ana"))).scalar_one()
    assert seen is not None
    await client.get("/api/waiter/floor", headers=ANA)
    async with async_session_test() as db:
        with system_scope():
            again = (
                await db.execute(select(User.last_seen_at).where(User.id == "u-ana"))
            ).scalar_one()
    assert again == seen


# --------------------------------------------------------------------------- party size (S3)
@pytest.mark.asyncio
async def test_the_waiter_can_say_how_many_guests_sat_down(client: AsyncClient, place):
    assert (await client.post("/api/waiter/tables/t9/seat", json={"guests": 3}, headers=ANA)).json()["guests"] == 3
    assert (await _floor(client))[9]["guests"] == 3
    assert (await client.post("/api/waiter/tables/t9/seat", json={"guests": 0}, headers=ANA)).status_code == 422
    # Still works without a number (and keeps the one given)
    assert (await client.post("/api/waiter/tables/t9/seat", headers=ANA)).status_code == 200
    assert (await _floor(client))[9]["guests"] == 3
    # Guests move along with their tab; merged tables add up
    await client.post("/api/waiter/tables/t7/seat", json={"guests": 2}, headers=ANA)
    await _guest_order(client)
    assert (await client.post("/api/waiter/tables/t7/move", json={"to_table_id": "t9"}, headers=ANA)).status_code == 200
    floor = await _floor(client)
    assert floor[9]["guests"] == 5 and floor[7]["guests"] is None
    # Clearing a table forgets them
    await client.post("/api/waiter/tables/t8/seat", json={"guests": 2}, headers=DRITON)
    assert (await client.post("/api/waiter/tables/t8/clear", headers=DRITON)).status_code == 200
    assert (await _floor(client))[8]["guests"] is None


@pytest.mark.asyncio
async def test_shift_summary_has_my_average_response_time(client: AsyncClient, place):
    s = (await client.get("/api/waiter/me/summary", headers=ANA)).json()
    assert s["responses"] == 0 and s["avg_response_s"] is None
    for _ in range(2):
        req = (await client.post("/api/guest/tables/7/requests", json={"kind": "water"}, headers=KEY7)).json()
        await client.post(f"/api/waiter/requests/{req['id']}/ack", headers=ANA)
        await client.post(f"/api/waiter/requests/{req['id']}/done", headers=ANA)
    s = (await client.get("/api/waiter/me/summary", headers=ANA)).json()
    assert s["responses"] == 2 and 0 <= s["avg_response_s"] < 60
    # Driton took none
    assert (await client.get("/api/waiter/me/summary", headers=DRITON)).json()["responses"] == 0
