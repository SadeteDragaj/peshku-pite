"""Phase 5 – kitchen display and menu manager: step times, undo / recall, item ticks, settings,
stations and option groups (modifiers)."""

import pytest
from httpx import AsyncClient

from app.models.menu import MenuCategory, MenuItem
from app.models.table import Table
from app.models.user import User
from app.tests.conftest import auth_for

OWNER = auth_for("u-owner", "owner")
KITCHEN = auth_for("u-kitchen", "kitchen")
WAITER = auth_for("u-waiter", "waiter")

GROUPS = [
    {
        "id": "side",
        "name": "Garnitura",
        "required": True,
        "max": 1,
        "options": [{"id": "fries", "name": "Patate"}, {"id": "rice", "name": "Oriz", "price": 0.5}],
    },
    {
        "id": "sauce",
        "name": "Salca",
        "max": 2,
        "options": [
            {"id": "tzatziki", "name": "Tzatziki"},
            {"id": "ajvar", "name": "Ajvar", "price": 0.5},
            {"id": "mayo", "name": "Majonezë", "price": 0.3},
        ],
    },
]


@pytest.fixture
async def place(db_session):
    db_session.add_all(
        [
            User(id="u-owner", email="o@x.com", hashed_password="x", role="owner"),
            User(id="u-kitchen", email="k@x.com", hashed_password="x", role="kitchen"),
            User(id="u-waiter", email="w@x.com", hashed_password="x", role="waiter"),
            Table(id="t7", number=7, seats=4, device_key="k7", session_id="s-1"),
            MenuCategory(id="c-grill", name="Zgara"),
        ]
    )
    await db_session.flush()
    db_session.add_all(
        [
            MenuItem(id="m-1", category_id="c-grill", name="Qebapa", price=6.0),
            MenuItem(id="m-2", category_id="c-grill", name="Fileto pule", price=8.5, option_groups=GROUPS),
        ]
    )
    await db_session.commit()


async def _order(client: AsyncClient, *lines: dict) -> dict:
    lines = lines or ({"menu_item_id": "m-1", "quantity": 2},)
    res = await client.post("/api/orders/", json={"table_id": "t7", "items": list(lines)}, headers=OWNER)
    assert res.status_code == 201, res.text
    return res.json()


async def _status(client: AsyncClient, oid: str, status: str, who=KITCHEN):
    return await client.patch(f"/api/orders/{oid}/status", json={"status": status}, headers=who)


# --------------------------------------------------------------------------- step times, undo, recall
@pytest.mark.asyncio
async def test_each_step_records_when_it_happened(client: AsyncClient, place):
    o = await _order(client)
    assert o["preparing_at"] is None and o["ready_at"] is None
    o = (await _status(client, o["id"], "preparing")).json()
    assert o["preparing_at"] and o["ready_at"] is None
    o = (await _status(client, o["id"], "ready")).json()
    assert o["ready_at"]
    o = (await _status(client, o["id"], "served", WAITER)).json()
    assert o["served_at"]


@pytest.mark.asyncio
async def test_undo_goes_one_step_back_and_forgets_that_step(client: AsyncClient, place):
    o = await _order(client)
    await _status(client, o["id"], "preparing")
    await _status(client, o["id"], "ready")
    res = await client.post(f"/api/orders/{o['id']}/undo", headers=KITCHEN)
    assert res.status_code == 200
    assert res.json()["status"] == "preparing" and res.json()["ready_at"] is None
    assert res.json()["preparing_at"]  # the earlier step stays
    res = await client.post(f"/api/orders/{o['id']}/undo", headers=KITCHEN)
    assert res.json()["status"] == "pending"
    res = await client.post(f"/api/orders/{o['id']}/undo", headers=KITCHEN)
    assert res.status_code == 400  # nothing before "new"


@pytest.mark.asyncio
async def test_undo_permissions_follow_the_role_matrix(client: AsyncClient, place):
    o = await _order(client)
    await _status(client, o["id"], "preparing")
    # A waiter can't move the kitchen's work back…
    assert (await client.post(f"/api/orders/{o['id']}/undo", headers=WAITER)).status_code == 403
    await _status(client, o["id"], "ready")
    await _status(client, o["id"], "served", WAITER)
    # …but can take back their own mis-tapped "served"
    res = await client.post(f"/api/orders/{o['id']}/undo", headers=WAITER)
    assert res.status_code == 200 and res.json()["status"] == "ready" and res.json()["served_at"] is None


@pytest.mark.asyncio
async def test_status_patch_still_never_goes_backwards(client: AsyncClient, place):
    o = await _order(client)
    await _status(client, o["id"], "preparing")
    assert (await _status(client, o["id"], "pending")).status_code == 400


@pytest.mark.asyncio
async def test_recall_lists_the_latest_completed_tickets_first(client: AsyncClient, place):
    ids = []
    for _ in range(3):
        o = await _order(client)
        await _status(client, o["id"], "preparing")
        await _status(client, o["id"], "ready")
        ids.append(o["id"])
    still_cooking = await _order(client)
    res = await client.get("/api/orders/completed?limit=2", headers=KITCHEN)
    assert res.status_code == 200
    got = [o["id"] for o in res.json()]
    assert got == [ids[2], ids[1]]
    assert still_cooking["id"] not in got


# --------------------------------------------------------------------------- item ticks
@pytest.mark.asyncio
async def test_kitchen_ticks_items_off(client: AsyncClient, place):
    o = await _order(client, {"menu_item_id": "m-1"}, {"menu_item_id": "m-2", "option_ids": ["fries"]})
    first = o["items"][0]["id"]
    url = f"/api/orders/{o['id']}/items/{first}/done"
    res = await client.put(url, json={"done": True}, headers=KITCHEN)
    assert res.status_code == 200
    done = {i["id"]: i["done_at"] for i in res.json()["items"]}
    assert done[first] and list(done.values()).count(None) == 1
    again = await client.put(url, json={"done": True}, headers=KITCHEN)  # a retried tap
    assert again.json()["items"][0]["done_at"] == res.json()["items"][0]["done_at"]
    res = await client.put(url, json={"done": False}, headers=KITCHEN)
    assert res.json()["items"][0]["done_at"] is None
    assert (await client.put(url, json={"done": True}, headers=WAITER)).status_code == 403
    assert (
        await client.put(f"/api/orders/{o['id']}/items/nope/done", json={"done": True}, headers=KITCHEN)
    ).status_code == 404


# --------------------------------------------------------------------------- settings & stations
@pytest.mark.asyncio
async def test_settings_have_defaults_and_validate(client: AsyncClient, place):
    res = await client.get("/api/restaurant/settings", headers=KITCHEN)
    assert res.status_code == 200
    assert res.json()["kitchen_warn_min"] == 8 and res.json()["kitchen_late_min"] == 15
    assert [s["code"] for s in res.json()["stations"]] == ["kitchen", "bar"]

    assert (
        await client.put("/api/restaurant/settings", json={"kitchen_warn_min": 9}, headers=KITCHEN)
    ).status_code == 403
    bad = await client.put("/api/restaurant/settings", json={"kitchen_warn_min": 20}, headers=OWNER)
    assert bad.status_code == 422  # amber after red
    stations = [
        {"code": "kitchen", "name": "Zgara"},
        {"code": "bar", "name": "Bari"},
        {"code": "pizza", "name": "Pica"},
    ]
    res = await client.put(
        "/api/restaurant/settings", json={"stations": stations, "kitchen_warn_min": 6}, headers=OWNER
    )
    assert res.status_code == 200 and res.json()["kitchen_warn_min"] == 6
    assert (await client.get("/api/restaurant/settings", headers=KITCHEN)).json()["stations"][2]["name"] == "Pica"


@pytest.mark.asyncio
async def test_a_station_in_use_cannot_be_removed_and_items_need_a_known_station(client: AsyncClient, place):
    res = await client.put(
        "/api/restaurant/settings", json={"stations": [{"code": "bar", "name": "Bari"}]}, headers=OWNER
    )
    assert res.status_code == 400 and "kitchen" in res.json()["detail"]
    res = await client.post(
        "/api/menu/items", json={"category_id": "c-grill", "name": "X", "price": 1, "station": "moon"}, headers=OWNER
    )
    assert res.status_code == 400
    res = await client.patch("/api/menu/items/m-1", json={"station": "bar"}, headers=OWNER)
    assert res.status_code == 200 and res.json()["station"] == "bar"


@pytest.mark.asyncio
async def test_sold_out_time_is_kept_for_staff(client: AsyncClient, place):
    res = await client.put("/api/menu/items/m-1/availability", json={"available": False}, headers=KITCHEN)
    assert res.json()["sold_out_at"]
    res = await client.put("/api/menu/items/m-1/availability", json={"available": True}, headers=KITCHEN)
    assert res.json()["sold_out_at"] is None


@pytest.mark.asyncio
async def test_an_ordered_item_is_hidden_not_deleted(client: AsyncClient, place):
    await _order(client)
    res = await client.delete("/api/menu/items/m-1", headers=OWNER)
    assert res.status_code == 409
    assert (await client.delete("/api/menu/categories/c-grill", headers=OWNER)).status_code == 409


# --------------------------------------------------------------------------- option groups (modifiers)
@pytest.mark.asyncio
async def test_options_are_priced_by_the_server_and_shown_to_the_kitchen(client: AsyncClient, place):
    o = await _order(client, {"menu_item_id": "m-2", "quantity": 2, "option_ids": ["rice", "ajvar", "tzatziki"]})
    line = o["items"][0]
    assert line["unit_price"] == 9.5  # 8.50 + rice 0.50 + ajvar 0.50
    assert line["subtotal"] == 19.0
    assert [(a["name"], a["group"]) for a in line["addons"]] == [
        ("Oriz", "Garnitura"),
        ("Ajvar", "Salca"),
        ("Tzatziki", "Salca"),
    ]


@pytest.mark.parametrize(
    "options,why",
    [
        ([], "required group left empty"),
        (["fries", "rice"], "two in a pick-one group"),
        (["fries", "tzatziki", "ajvar", "mayo"], "three sauces, max 2"),
        (["fries", "bacon"], "not offered"),
    ],
)
@pytest.mark.asyncio
async def test_invalid_option_choices_are_refused(client: AsyncClient, place, options, why):
    res = await client.post(
        "/api/orders/",
        json={"table_id": "t7", "items": [{"menu_item_id": "m-2", "option_ids": options}]},
        headers=OWNER,
    )
    assert res.status_code == 400, why


@pytest.mark.asyncio
async def test_option_groups_are_validated_and_reach_the_guest_menu(client: AsyncClient, place):
    dup = [GROUPS[0], {**GROUPS[1], "options": [{"id": "fries", "name": "again"}]}]
    assert (await client.patch("/api/menu/items/m-1", json={"option_groups": dup}, headers=OWNER)).status_code == 422
    empty = [{"id": "g", "name": "G", "options": []}]
    assert (await client.patch("/api/menu/items/m-1", json={"option_groups": empty}, headers=OWNER)).status_code == 422
    res = await client.patch("/api/menu/items/m-1", json={"option_groups": GROUPS[:1]}, headers=OWNER)
    assert res.status_code == 200
    menu = (await client.get("/api/guest/menu")).json()
    item = {i["id"]: i for c in menu for i in c["items"]}["m-1"]
    assert item["option_groups"][0]["options"][1] == {"id": "rice", "name": "Oriz", "name_en": "", "price": 0.5}
