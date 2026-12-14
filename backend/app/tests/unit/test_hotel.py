"""Hotel mode: check-in, the last-name check at the room's QR code, and the end of a stay –
and restaurants, which must not notice that any of it exists."""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.tenant import TenantContext, system_scope
from app.core.tenant_config import is_hotel, read_settings
from app.core.tenant_resolver import cache
from app.main import app
from app.models.menu import MenuCategory, MenuItem
from app.models.service import TabClosure
from app.models.table import Table
from app.models.tenant import AuditLog, Tenant, Zone
from app.models.user import User
from app.services import stays
from app.tests.conftest import TENANT_A, TEST_DATABASE_URL, async_session_test, auth_for, make_tenant

HOTEL = TenantContext(tenant_id="hotel-h", slug="courtyard-demo")
HOTEL_2 = TenantContext(tenant_id="hotel-2", slug="other-hotel")
ROOMS = "/api/hotel/rooms"
KEY = {"X-Table-Key": "key-412"}


def _guest(path: str = "", number: int = 412, slug: str = HOTEL.slug) -> str:
    return f"/api/guest/{slug}/tables/{number}{path}"


def _in(days: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


async def _add_hotel(ctx: TenantContext, p: str) -> None:
    async with async_session_test() as db:
        await make_tenant(db, ctx, f"Hotel {p}")
        with system_scope():
            (await db.get(Tenant, ctx.tenant_id)).settings = {"venue": "hotel"}
            await db.commit()
    async with async_session_test() as db:
        db.info["tenant"] = ctx
        for role in ("owner", "manager", "waiter", "kitchen"):
            db.add(User(id=f"{p}-{role}", email=f"{p}-{role}@x.com", hashed_password="x", role=role))
        db.add_all([Zone(id=f"{p}-z4", name="Floor 4"), MenuCategory(id=f"{p}-c", name="All day")])
        await db.flush()
        db.add_all(
            [
                Table(id=f"{p}-412", number=412, device_key="key-412", zone_id=f"{p}-z4"),
                Table(id=f"{p}-413", number=413, device_key="key-413", zone_id=f"{p}-z4"),
                MenuItem(id=f"{p}-club", category_id=f"{p}-c", name="Club sandwich", price=12.0),
            ]
        )
        await db.commit()


@pytest_asyncio.fixture
async def hotel(client: AsyncClient) -> dict:
    """A hotel with rooms 412 and 413; returns the manager's headers."""
    await _add_hotel(HOTEL, "h")
    cache.invalidate()
    return auth_for("h-manager", "manager", HOTEL)


async def _check_in(client, staff, name="Krasniqi", room="h-412", days=2.0):
    return await client.post(
        f"{ROOMS}/{room}/check-in", headers=staff, json={"last_name": name, "checkout_at": _in(days)}
    )


async def _verify(client, name="Krasniqi", number=412, slug=HOTEL.slug):
    return await client.post(
        _guest("/verify", number, slug), headers={"X-Table-Key": f"key-{number}"}, json={"last_name": name}
    )


async def _signed_in(client, name="Krasniqi", number=412) -> dict:
    res = await _verify(client, name, number)
    assert res.status_code == 200, res.text
    return {"X-Table-Key": f"key-{number}", "X-Stay-Token": res.json()["stay_token"]}


async def _order(client, headers, number=412):
    return await client.post(
        _guest("/orders", number), headers=headers, json={"items": [{"menu_item_id": "h-club", "quantity": 1}]}
    )


async def _set(table_id: str, **values) -> None:
    async with async_session_test() as db:
        with system_scope():
            room = await db.get(Table, table_id)
            for k, v in values.items():
                setattr(room, k, v)
            await db.commit()


# --------------------------------------------------------------------------- the name check
@pytest.mark.parametrize(
    "typed,expected,same",
    [
        ("KRASNIQI", "Krasniqi", True),
        (" krasniqi ", "Krasniqi", True),
        ("Celaj", "Çelaj", True),
        ("Hoxhe", "Hoxhë", True),
        ("Mueller", "Müller", True),
        ("Muller", "Müller", True),
        ("MUELLER", "Müller", True),  # ü sent as u + combining dots
        ("Strauss", "Strauß", True),
        ("Dordevic", "Đorđević", True),
        ("yildiz", "Yıldız", True),
        ("ozturk", "ÖZTÜRK", True),
        ("berisha krasniqi", "Berisha-Krasniqi", True),
        ("O’Brien", "O'Brien", True),
        ("Иванов", "ИВАНОВ", True),
        ("Krasniq", "Krasniqi", False),
        ("Gashi", "Krasniqi", False),
        ("", "Krasniqi", False),
        ("---", "'", False),  # nothing left after cleaning never matches nothing
    ],
)
def test_same_name(typed, expected, same):
    assert stays.same_name(typed, expected) is same


@pytest.mark.asyncio
async def test_guest_confirms_last_name_and_orders(client: AsyncClient, hotel):
    res = await _check_in(client, hotel, "Çelaj")
    assert res.status_code == 200, res.text
    assert res.json()["guest_last_name"] == "Çelaj" and res.json()["zone_name"] == "Floor 4"
    # The QR code alone opens nothing
    for method, path in (("GET", ""), ("GET", "/tab"), ("GET", "/requests"), ("GET", "/stay")):
        denied = await client.request(method, _guest(path), headers=KEY)
        assert denied.status_code == 401 and denied.json()["detail"] == "stay_required", path
    assert (await _order(client, KEY)).status_code == 401
    # …and the name alone, without the QR code's key, neither
    no_key = await client.post(_guest("/verify"), headers={"X-Table-Key": "nope"}, json={"last_name": "Celaj"})
    assert no_key.status_code == 401

    phone = await _signed_in(client, "celaj")
    stay = (await client.get(_guest("/stay"), headers=phone)).json()
    assert stay["room_number"] == 412 and stay["guest_last_name"] == "Çelaj"
    assert (await _order(client, phone)).status_code == 201
    assert (await client.get(_guest("/tab"), headers=phone)).json()["total"] == 12.0
    rooms = {r["number"]: r for r in (await client.get(ROOMS, headers=hotel)).json()}
    assert rooms[412]["total"] == 12.0 and rooms[413]["guest_last_name"] is None


@pytest.mark.asyncio
async def test_wrong_name_and_vacant_room_look_the_same(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    wrong, vacant = await _verify(client, "Gashi"), await _verify(client, "Gashi", 413)
    assert wrong.status_code == vacant.status_code == 401
    assert wrong.json() == vacant.json() == {"detail": "stay_not_found"}


@pytest.mark.asyncio
async def test_five_wrong_names_lock_the_room_for_a_few_minutes(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    phone = await _signed_in(client)
    for _ in range(5):
        assert (await _verify(client, "Gashi")).status_code == 401
    locked = await _verify(client)  # even the right name
    assert locked.status_code == 429 and locked.json()["detail"] == "verify_locked"
    assert 0 < int(locked.headers["Retry-After"]) <= 301
    assert (await _order(client, phone)).status_code == 201  # the real guest isn't disturbed
    assert (await _verify(client, "Gashi", 413)).status_code == 401  # nor is any other room
    await _set("h-412", verify_locked_until=datetime.now(timezone.utc) - timedelta(seconds=1))
    assert (await _verify(client)).status_code == 200


@pytest.mark.asyncio
@pytest.mark.skipif(not TEST_DATABASE_URL.startswith("postgresql"), reason="needs row locks (TEST_DATABASE_URL)")
async def test_guesses_sent_at_once_are_all_counted(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    codes = [r.status_code for r in await asyncio.gather(*(_verify(client, f"Guess{i}") for i in range(20)))]
    assert sorted(codes) == [401] * 5 + [429] * 15


@pytest.mark.asyncio
async def test_a_right_name_resets_the_count(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    for _ in range(3):
        for _ in range(4):
            assert (await _verify(client, "Gashi")).status_code == 401
        assert (await _verify(client)).status_code == 200


# --------------------------------------------------------------------------- the end of a stay
@pytest.mark.asyncio
async def test_checkout_signs_the_phone_out_and_the_next_guest_starts_clean(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    old = await _signed_in(client)
    order = (await _order(client, old)).json()
    close = "/api/waiter/tables/h-412/close"
    assert (
        await client.post(close, headers=hotel, json={"payment_method": "card"})
    ).status_code == 400  # not delivered
    for status in ("preparing", "ready", "served"):
        await client.patch(f"/api/orders/{order['id']}/status", headers=hotel, json={"status": status})
    # "Clear" would lose the bill
    assert (await client.post("/api/waiter/tables/h-412/clear", headers=hotel)).status_code == 400
    out = await client.post(close, headers=hotel, json={"payment_method": "card"})
    assert out.status_code == 200 and out.json()["total"] == 12.0
    async with async_session_test() as db:
        with system_scope():
            assert [c.total for c in (await db.execute(select(TabClosure))).scalars()] == [12.0]
            room = await db.get(Table, "h-412")
            assert room.guest_last_name is None and room.checkout_at is None
    assert (await client.get(_guest("/tab"), headers=old)).status_code == 401
    assert (await _verify(client)).status_code == 401

    # The next guest has the same last name: the old phone still gets nothing
    assert (await _check_in(client, hotel)).status_code == 200
    assert (await client.get(_guest("/tab"), headers=old)).status_code == 401
    new = await _signed_in(client)
    assert (await client.get(_guest("/tab"), headers=new)).json()["orders"] == []


@pytest.mark.asyncio
async def test_access_ends_at_checkout_time_and_extending_keeps_the_phone_signed_in(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    phone = await _signed_in(client)
    await _set("h-412", checkout_at=datetime.now(timezone.utc) - timedelta(minutes=1))
    assert (await _order(client, phone)).status_code == 401
    assert (await _verify(client)).status_code == 401
    rooms = {r["number"]: r for r in (await client.get(ROOMS, headers=hotel)).json()}
    assert rooms[412]["overdue"] is True and rooms[413]["overdue"] is False
    assert (await _check_in(client, hotel, "Gashi")).status_code == 409  # settle the last guest first

    res = await client.patch(f"{ROOMS}/h-412/stay", headers=hotel, json={"checkout_at": _in(1)})
    assert res.status_code == 200 and res.json()["overdue"] is False
    assert (await _order(client, phone)).status_code == 201


@pytest.mark.asyncio
async def test_reception_corrects_a_name_and_unlocks(client: AsyncClient, hotel):
    await _check_in(client, hotel, "Krasnici")
    for _ in range(5):
        await _verify(client)
    res = await client.patch(f"{ROOMS}/h-412/stay", headers=hotel, json={"last_name": "Krasniqi"})
    assert res.status_code == 200
    assert (await _verify(client)).status_code == 200
    assert (await client.patch(f"{ROOMS}/h-413/stay", headers=hotel, json={"last_name": "X"})).status_code == 409


@pytest.mark.asyncio
async def test_moving_rooms_takes_the_stay_along_but_never_into_an_occupied_room(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    old = await _signed_in(client)
    await _order(client, old)
    await _check_in(client, hotel, "Gashi", "h-413")
    move = "/api/waiter/tables/h-412/move"
    res = await client.post(move, headers=hotel, json={"to_table_id": "h-413"})
    assert res.status_code == 409 and res.json()["detail"] == "room_occupied"
    await client.post("/api/waiter/tables/h-413/close", headers=hotel, json={})
    assert (await client.post(move, headers=hotel, json={"to_table_id": "h-413"})).status_code == 200
    assert (await client.get(_guest("/tab"), headers=old)).status_code == 401
    new = await _signed_in(client, number=413)
    assert (await client.get(_guest("/tab", 413), headers=new)).json()["total"] == 12.0


# --------------------------------------------------------------------------- reception
@pytest.mark.asyncio
async def test_check_in_is_validated(client: AsyncClient, hotel):
    url = f"{ROOMS}/h-412/check-in"
    for body in (
        {"last_name": "  ", "checkout_at": _in(1)},
        {"last_name": "--", "checkout_at": _in(1)},
        {"last_name": "Gashi", "checkout_at": _in(-1)},
        {"last_name": "Gashi", "checkout_at": "2099-01-01T11:00:00"},  # no time zone
        {"last_name": "Gashi"},
    ):
        assert (await client.post(url, headers=hotel, json=body)).status_code == 422, body
    assert (await _check_in(client, hotel)).status_code == 200
    again = await _check_in(client, hotel, "Gashi")
    assert again.status_code == 409 and again.json()["detail"] == "room_occupied"
    assert (await _check_in(client, hotel, room="nope")).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("role,ok", [("owner", True), ("manager", True), ("waiter", False), ("kitchen", False)])
async def test_only_managers_handle_stays(client: AsyncClient, hotel, role, ok):
    staff = auth_for(f"h-{role}", role, HOTEL)
    codes = [
        (await client.get(ROOMS, headers=staff)).status_code,
        (await _check_in(client, staff)).status_code,
        (await client.patch(f"{ROOMS}/h-412/stay", headers=staff, json={"last_name": "Gashi"})).status_code,
    ]
    assert codes == ([200] * 3 if ok else [403] * 3)


@pytest.mark.asyncio
async def test_guest_names_stay_out_of_the_log_and_table_lists(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    for path in ("/api/tables/", "/api/waiter/floor"):
        assert "Krasniqi" not in (await client.get(path, headers=hotel)).text
    async with async_session_test() as db:
        with system_scope():
            logs = (await db.execute(select(AuditLog).where(AuditLog.action == "check_in"))).scalars().all()
    assert len(logs) == 1 and "Krasniqi" not in str(logs[0].data)


@pytest.mark.asyncio
async def test_hotels_are_isolated_from_each_other(client: AsyncClient, hotel):
    await _add_hotel(HOTEL_2, "h2")
    cache.invalidate()
    await _check_in(client, hotel)
    other = auth_for("h2-owner", "owner", HOTEL_2)
    assert "Krasniqi" not in (await client.get(ROOMS, headers=other)).text
    assert (await _check_in(client, other, room="h-413")).status_code == 404
    res = await client.patch(f"{ROOMS}/h-412/stay", headers=other, json={"last_name": "Gashi"})
    assert res.status_code == 404
    # Same room number and key, other hotel: neither the name nor the token works there
    assert (await _verify(client, slug=HOTEL_2.slug)).status_code == 401
    phone = await _signed_in(client)
    assert (await client.get(_guest("/stay", slug=HOTEL_2.slug), headers=phone)).status_code == 401
    assert (await client.get(_guest("/stay"), headers=phone)).status_code == 200


# --------------------------------------------------------------------------- real time
@pytest.mark.asyncio
async def test_socket_needs_the_stay_never_replays_and_closes_at_checkout(client: AsyncClient, hotel):
    await _check_in(client, hotel)
    phone = await _signed_in(client)
    url = f"/ws/orders?slug={HOTEL.slug}&table=412&key=key-412"
    tc = TestClient(app)
    for bad in (url, f"{url}&stay=wrong"):
        with pytest.raises(WebSocketDisconnect):
            with tc.websocket_connect(bad) as ws:
                ws.receive_text()
    with tc.websocket_connect(f"{url}&stay={phone['X-Stay-Token']}&last_seq=0") as ws:
        assert ws.receive_json()["event"] == "hello"
        assert ws.receive_json()["event"] == "resync_required"  # not the previous guest's events


@pytest.mark.asyncio
async def test_writer_stops_at_the_end_of_the_stay():
    from app.api.ws import Conn, Subscriber, manager

    class Socket:
        sent: list

        def __init__(self):
            self.sent = []

        async def send_json(self, message):
            self.sent.append(message["event"])

    conn = Conn(Socket(), Subscriber(tenant_id="h", kind="table", table_id="r", stay=True))
    for seq, name in enumerate(("order_created", "table_cleared", "order_created"), 1):
        manager.enqueue(conn, {"event": name, "seq": seq})
    await manager.writer(conn)  # returns: the endpoint then closes the socket
    assert conn.ws.sent == ["order_created", "table_cleared"]


# --------------------------------------------------------------------------- restaurants
@pytest.mark.asyncio
async def test_restaurants_are_unchanged(client: AsyncClient, db_session):
    """No ``venue`` stored (Peshku, Salt): the table key is enough and hotel routes don't exist."""
    db_session.add(Table(id="t7", number=7, device_key="key-7"))
    db_session.add(User(id="u-o", email="o@a.com", hashed_password="x", role="owner"))
    await db_session.commit()
    slug, key, owner = TENANT_A.slug, {"X-Table-Key": "key-7"}, auth_for("u-o", "owner")
    config = (await client.get("/api/tenant/config", params={"slug": slug})).json()
    assert config["settings"]["venue"] == "restaurant"
    table = await client.get(_guest(number=7, slug=slug), headers=key)
    assert table.status_code == 200
    assert set(table.json()) == {"id", "number", "seats", "session_id", "ordering_paused"}
    assert (await _verify(client, number=7, slug=slug)).status_code == 404
    assert (await client.get(_guest("/stay", 7, slug), headers=key)).status_code == 404
    res = await client.get(ROOMS, headers=owner)
    assert res.status_code == 403 and res.json()["detail"] == "not_a_hotel"
    assert (await _check_in(client, owner, room="t7")).status_code == 403


@pytest.mark.asyncio
async def test_venue_survives_settings_changes_and_broken_settings(client: AsyncClient, hotel):
    res = await client.put(
        "/api/restaurant/settings", headers=hotel, json={"kitchen_warn_min": 5, "venue": "restaurant"}
    )
    assert res.status_code in (200, 422)
    async with async_session_test() as db:
        with system_scope():
            assert is_hotel(await db.get(Tenant, HOTEL.tenant_id))
    # Hand-edited and unreadable: the last-name check must stay on
    broken = read_settings({"venue": "hotel", "kitchen_warn_min": "lots"})
    assert broken.venue == "hotel" and broken.kitchen_warn_min == 8
    assert read_settings({"kitchen_warn_min": "lots"}).venue == "restaurant"
