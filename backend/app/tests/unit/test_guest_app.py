"""Phase 4 – what the guest app relies on: allergens, live sold-out, restaurant state."""

import pytest
from httpx import AsyncClient
from sqlalchemy import update

from app.api.ws import Conn, Subscriber, manager
from app.core.tenant import system_scope
from app.models.menu import MenuCategory, MenuItem
from app.models.table import Table
from app.models.tenant import Restaurant
from app.models.user import User
from app.tests.conftest import async_session_test, auth_for
from app.tests.unit.test_realtime import FakeWs

OWNER = auth_for("u-owner", "owner")
KITCHEN = auth_for("u-kitchen", "kitchen")
KEY = "tablet-key-7"


@pytest.fixture
async def place(db_session):
    db_session.add_all(
        [
            User(id="u-owner", email="o@x.com", hashed_password="x", role="owner"),
            User(id="u-kitchen", email="k@x.com", hashed_password="x", role="kitchen"),
            Table(id="t7", number=7, seats=4, device_key=KEY, session_id="s-1"),
            MenuCategory(id="c-grill", name="Zgara", name_en="Grill"),
        ]
    )
    await db_session.flush()
    db_session.add(MenuItem(id="m-1", category_id="c-grill", name="Qebapa", price=6.0))
    await db_session.commit()


def _item(**extra) -> dict:
    return {"category_id": "c-grill", "name": "Fileto pule", "price": 8.5, **extra}


@pytest.mark.asyncio
async def test_allergens_round_trip_to_the_guest_menu(client: AsyncClient, place):
    res = await client.post("/api/menu/items", json=_item(allergens=["dairy", "gluten", "dairy"]), headers=OWNER)
    assert res.status_code == 201, res.text
    assert res.json()["allergens"] == ["dairy", "gluten"]  # duplicates dropped, order kept
    item_id = res.json()["id"]
    res = await client.patch(f"/api/menu/items/{item_id}", json={"allergens": ["gluten_free"]}, headers=OWNER)
    assert res.status_code == 200 and res.json()["allergens"] == ["gluten_free"]

    menu = (await client.get("/api/guest/menu")).json()
    by_id = {i["id"]: i for c in menu for i in c["items"]}
    assert by_id[item_id]["allergens"] == ["gluten_free"]
    assert by_id["m-1"]["allergens"] == []  # not recorded: the guest app shows nothing


@pytest.mark.parametrize("bad", [["bacon"], ["Gluten"], "gluten"])
@pytest.mark.asyncio
async def test_unknown_allergen_codes_are_refused(client: AsyncClient, place, bad):
    res = await client.post("/api/menu/items", json=_item(allergens=bad), headers=OWNER)
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_sold_out_reaches_every_tablet_live(client: AsyncClient, place):
    tablet = Conn(FakeWs(), Subscriber("rest-a", "table", table_id="t7", branch_id="branch-a"))
    manager.register(tablet)
    res = await client.put("/api/menu/items/m-1/availability", json={"available": False}, headers=KITCHEN)
    assert res.status_code == 200
    events = []
    while not tablet.queue.empty():
        events.append(tablet.queue.get_nowait())
    assert [e["event"] for e in events] == ["menu_changed"]
    menu = (await client.get("/api/guest/menu")).json()
    assert {i["id"]: i["available"] for c in menu for i in c["items"]}["m-1"] is False


@pytest.mark.asyncio
async def test_restaurant_info_carries_branding_for_the_welcome_screen(client: AsyncClient, place):
    async with async_session_test() as db:
        with system_scope():
            await db.execute(
                update(Restaurant)
                .where(Restaurant.id == "rest-a")
                .values(branding={"accent": "#E9963F", "intro": {"sq": "Mirë se vini", "en": "Welcome"}})
            )
            await db.commit()
    info = (await client.get("/api/guest/restaurant")).json()
    assert info["name"] == "Restaurant A"
    assert info["branding"]["intro"]["en"] == "Welcome"
    assert "settings" not in info  # internal settings never reach guests


@pytest.mark.asyncio
async def test_guests_see_the_branding_display_name(client: AsyncClient, place):
    async with async_session_test() as db:
        with system_scope():
            await db.execute(
                update(Restaurant).where(Restaurant.id == "rest-a").values(branding={"display_name": " Te Peshku "})
            )
            await db.commit()
    assert (await client.get("/api/guest/restaurant")).json()["name"] == "Te Peshku"
    async with async_session_test() as db:
        with system_scope():
            assert (await db.get(Restaurant, "rest-a")).name == "Restaurant A"  # the account name is unchanged


@pytest.mark.asyncio
async def test_a_suspended_restaurant_is_unavailable_to_guests(client: AsyncClient, place):
    async with async_session_test() as db:
        with system_scope():
            await db.execute(update(Restaurant).where(Restaurant.id == "rest-a").values(status="suspended"))
            await db.commit()
    for path in ("/api/guest/restaurant", "/api/guest/menu", "/api/guest/tables/7"):
        res = await client.get(path, headers={"X-Table-Key": KEY})
        assert (res.status_code, res.json()["detail"]) == (403, "restaurant_unavailable"), path
    res = await client.post(
        "/api/guest/tables/7/orders", json={"items": [{"menu_item_id": "m-1"}]}, headers={"X-Table-Key": KEY}
    )
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_an_order_note_reaches_the_kitchen(client: AsyncClient, place):
    res = await client.post(
        "/api/guest/tables/7/orders",
        json={"items": [{"menu_item_id": "m-1", "quantity": 2}], "notes": "sillni pijet menjëherë"},
        headers={"X-Table-Key": KEY},
    )
    assert res.status_code == 201
    assert res.json()["notes"] == "sillni pijet menjëherë"
