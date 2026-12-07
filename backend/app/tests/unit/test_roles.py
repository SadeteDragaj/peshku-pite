"""Device pairing, pausing guest ordering, feature flags and the platform super-admin."""

from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import AsyncClient
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.core.security import hash_password
from app.core.tenant import TenantContext, system_scope
from app.main import app
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem
from app.models.table import Table
from app.models.tenant import Device, Tenant
from app.models.user import User
from app.tests.conftest import TENANT_A, async_session_test, auth_for, make_tenant

PW = "StrongPass1!"
OWNER = auth_for("u-owner", "owner")
SLUG = TENANT_A.slug


@pytest_asyncio.fixture
async def place(db_session):
    db_session.add_all(
        [
            User(id="u-owner", email="owner@a.com", hashed_password=hash_password(PW), role="owner"),
            User(id="u-waiter", email="waiter@a.com", hashed_password=hash_password(PW), role="waiter"),
            Table(id="t7", number=7, device_key="key-7"),
            Table(id="t9", number=9, device_key="key-9"),
            MenuCategory(id="c1", name="Peshku"),
        ]
    )
    await db_session.flush()
    db_session.add(MenuItem(id="m1", category_id="c1", name="Levrek", price=9.5))
    for oid, table in (("o-7", "t7"), ("o-9", "t9")):
        o = Order(id=oid, table_id=table)
        o.items.append(OrderItem(menu_item_id="m1", name="Levrek", unit_price=9.5, subtotal=9.5))
        db_session.add(o)
    await db_session.commit()


async def _pair_code(client: AsyncClient, body: dict, headers: dict = OWNER) -> dict:
    resp = await client.post("/api/devices/", headers=headers, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


# =========================================================================== devices
@pytest.mark.asyncio
async def test_kitchen_display_pairs_once_and_stays_signed_in_until_unpaired(client: AsyncClient, place):
    created = await _pair_code(client, {"kind": "kitchen", "name": "Pass"})
    code = created["code"]
    assert len(code) == 9

    paired = await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": code.lower()})
    assert paired.status_code == 200 and paired.json()["kind"] == "kitchen"
    device = {"Authorization": f"Bearer {paired.json()['device_token']}"}
    # The code works once
    assert (await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": code})).status_code == 400

    # A kitchen display can do kitchen things…
    me = (await client.get("/api/auth/me", headers=device)).json()
    assert me["is_device"] and me["role"] == "kitchen" and me["restaurant"]["slug"] == SLUG
    orders = (await client.get("/api/orders/", headers=device)).json()
    assert {o["id"] for o in orders["items"]} == {"o-7", "o-9"}
    assert (
        await client.patch("/api/orders/o-7/status", headers=device, json={"status": "preparing"})
    ).status_code == 200
    assert (
        await client.put("/api/menu/items/m1/availability", headers=device, json={"available": False})
    ).status_code == 200
    # …and nothing else
    for path in ("/api/manager/summary", "/api/manager/staff", "/api/devices/"):
        assert (await client.get(path, headers=device)).status_code == 403
    with TestClient(app).websocket_connect(f"/ws/orders?token={paired.json()['device_token']}"):
        pass

    # Unpairing signs it out at once
    assert (await client.delete(f"/api/devices/{created['device']['id']}", headers=OWNER)).status_code == 200
    assert (await client.get("/api/orders/", headers=device)).status_code == 401
    with pytest.raises(WebSocketDisconnect):
        with TestClient(app).websocket_connect(f"/ws/orders?token={paired.json()['device_token']}") as ws:
            ws.receive_text()


@pytest.mark.asyncio
async def test_expired_or_wrong_codes_are_refused(client: AsyncClient, place):
    created = await _pair_code(client, {"kind": "kitchen"})
    assert (await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": "AAAA-AAAA"})).status_code == 400
    async with async_session_test() as db:
        db.info["tenant"] = TENANT_A
        device = await db.get(Device, created["device"]["id"])
        device.pairing_expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        await db.commit()
    resp = await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": created["code"]})
    assert resp.status_code == 400
    # A fresh code for the same device works
    fresh = (await client.post(f"/api/devices/{created['device']['id']}/code", headers=OWNER)).json()
    assert (await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": fresh["code"]})).status_code == 200


@pytest.mark.asyncio
async def test_table_tablet_pairs_to_the_table_key_and_unpairing_rotates_it(client: AsyncClient, place):
    created = await _pair_code(client, {"kind": "table", "table_id": "t7", "name": "Table 7"})
    paired = (await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": created["code"]})).json()
    assert paired["table_number"] == 7 and paired["device_key"] == "key-7"
    assert paired["tablet_path"] == f"/{SLUG}/t/7?key=key-7"
    await client.delete(f"/api/devices/{created['device']['id']}", headers=OWNER)
    assert (await client.get(f"/api/guest/{SLUG}/tables/7", headers={"X-Table-Key": "key-7"})).status_code == 401


@pytest.mark.asyncio
async def test_only_owner_and_manager_pair_devices(client: AsyncClient, place):
    waiter = auth_for("u-waiter", "waiter")
    assert (await client.post("/api/devices/", headers=waiter, json={"kind": "kitchen"})).status_code == 403
    assert (await client.get("/api/devices/", headers=waiter)).status_code == 403


# =========================================================================== feature flags
async def _features(**flags) -> None:
    async with async_session_test() as db:
        with system_scope():
            tenant = await db.get(Tenant, TENANT_A.tenant_id)
            tenant.features = {**(tenant.features or {}), **flags}
            await db.commit()


@pytest.mark.asyncio
async def test_features_switched_off_are_refused(client: AsyncClient, place):
    key = {"X-Table-Key": "key-7"}
    await _features(call_waiter=False, ratings=False, tablet_pairing=False)
    waiter = await client.post(f"/api/guest/{SLUG}/tables/7/requests", headers=key, json={"kind": "waiter"})
    assert (waiter.status_code, waiter.json()["detail"]) == (403, "feature_off")
    bill = await client.post(
        f"/api/guest/{SLUG}/tables/7/requests", headers=key, json={"kind": "bill", "payment_method": "cash"}
    )
    assert bill.status_code == 201  # request_bill is still on
    rating = await client.post(f"/api/guest/{SLUG}/tables/7/feedback", headers=key, json={"rating": 5})
    assert rating.status_code == 403
    assert (await client.post("/api/devices/", headers=OWNER, json={"kind": "kitchen"})).status_code == 403
    config = (await client.get("/api/tenant/config", params={"slug": SLUG})).json()
    assert config["features"]["call_waiter"] is False and config["features"]["request_bill"] is True


# =========================================================================== pause ordering
@pytest.mark.asyncio
async def test_paused_table_or_restaurant_refuses_guest_orders(client: AsyncClient, place):
    order = {"items": [{"menu_item_id": "m1"}]}
    key = {"X-Table-Key": "key-7"}

    await client.put("/api/manager/tables/t7/pause", headers=OWNER, json={"paused": True})
    assert (await client.get(f"/api/guest/{SLUG}/tables/7", headers=key)).json()["ordering_paused"] is True
    resp = await client.post(f"/api/guest/{SLUG}/tables/7/orders", headers=key, json=order)
    assert resp.status_code == 409 and resp.json()["detail"] == "ordering_paused"
    await client.put("/api/manager/tables/t7/pause", headers=OWNER, json={"paused": False})

    paused = await client.put("/api/restaurant/ordering-paused", headers=OWNER, json={"paused": True})
    assert paused.json() == {"ordering_paused": True}
    for number, table_key in ((7, "key-7"), (9, "key-9")):
        resp = await client.post(
            f"/api/guest/{SLUG}/tables/{number}/orders", headers={"X-Table-Key": table_key}, json=order
        )
        assert resp.status_code == 409
    waiter = auth_for("u-waiter", "waiter")
    assert (
        await client.put("/api/restaurant/ordering-paused", headers=waiter, json={"paused": False})
    ).status_code == 403
    await client.put("/api/restaurant/ordering-paused", headers=OWNER, json={"paused": False})
    assert (await client.post(f"/api/guest/{SLUG}/tables/7/orders", headers=key, json=order)).status_code == 201


# =========================================================================== super-admin
async def _superadmin(client: AsyncClient) -> dict:
    async with async_session_test() as db:
        with system_scope():  # super-admins belong to no tenant
            db.add(User(id="u-sa", email="ops@tablio.app", hashed_password=hash_password(PW), is_superadmin=True))
            await db.commit()
    return (await client.post("/api/auth/login", json={"email": "ops@tablio.app", "password": PW})).json()


@pytest.mark.asyncio
async def test_superadmin_signs_into_the_platform_not_a_restaurant(client: AsyncClient, place):
    login = await _superadmin(client)
    assert (login["role"], login["restaurant_slug"]) == ("superadmin", "")
    sa = {"Authorization": f"Bearer {login['access_token']}"}
    listed = (await client.get("/api/platform/tenants", headers=sa)).json()
    assert [r["slug"] for r in listed] == [SLUG] and listed[0]["orders"] == 2 and listed[0]["staff"] == 2
    # A platform token opens no restaurant, and a restaurant token opens no platform
    assert (await client.get("/api/orders/", headers=sa)).status_code == 401
    assert (await client.get("/api/platform/tenants", headers=OWNER)).status_code == 403
    refreshed = await client.post("/api/auth/refresh", json={"refresh_token": login["refresh_token"]})
    assert refreshed.status_code == 200 and refreshed.json()["role"] == "superadmin"


@pytest.mark.asyncio
async def test_switching_a_tenant_off_closes_it_at_once_and_on_again(client: AsyncClient, place, db_session):
    other = TenantContext(tenant_id="rest-b", slug="restaurant-b")
    await make_tenant(db_session, other)
    sa = {"Authorization": f"Bearer {(await _superadmin(client))['access_token']}"}
    key = {"X-Table-Key": "key-7"}
    # Warm the cache: the switch must not wait for it to expire
    assert (await client.get(f"/api/guest/{SLUG}/tables/7", headers=key)).status_code == 200
    off = await client.put(f"/api/platform/tenants/{TENANT_A.tenant_id}/active", headers=sa, json={"is_active": False})
    assert off.status_code == 200 and off.json()["is_active"] is False
    assert (await client.get(f"/api/guest/{SLUG}/tables/7", headers=key)).json()["detail"] == "tenant_inactive"
    assert (await client.get("/api/orders/", headers=OWNER)).status_code == 403
    login = await client.post("/api/auth/login", json={"email": "owner@a.com", "password": PW})
    assert login.status_code == 403
    assert (await client.get("/api/tenant/config", params={"slug": "restaurant-b"})).status_code == 200
    await client.put(f"/api/platform/tenants/{TENANT_A.tenant_id}/active", headers=sa, json={"is_active": True})
    assert (await client.get(f"/api/guest/{SLUG}/tables/7", headers=key)).status_code == 200
    assert (
        await client.put("/api/platform/tenants/nope/active", headers=sa, json={"is_active": True})
    ).status_code == 404
