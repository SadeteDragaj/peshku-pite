"""Device pairing, invites, branches, pausing guest ordering and the platform super-admin."""

from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api.ws import Subscriber, should_receive
from app.core.security import hash_password
from app.core.tenant import TenantContext, system_scope
from app.main import app
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem
from app.models.table import Table
from app.models.tenant import Branch, Device, Membership
from app.models.user import User
from app.tests.conftest import TENANT_A, async_session_test, auth_for, make_tenant

PW = "StrongPass1!"
OWNER = auth_for("u-owner", "owner")
SLUG = TENANT_A.slug


@pytest_asyncio.fixture
async def place(db_session):
    db_session.add(Branch(id="branch-a2", name="Second", slug="second"))
    await db_session.flush()
    db_session.add_all(
        [
            User(id="u-owner", email="owner@a.com", hashed_password=hash_password(PW), role="owner"),
            User(id="u-waiter", email="waiter@a.com", hashed_password=hash_password(PW), role="waiter"),
            Table(id="t7", number=7, device_key="key-7"),
            Table(id="t9", number=9, device_key="key-9", branch_id="branch-a2"),
            MenuCategory(id="c1", name="Peshku"),
        ]
    )
    await db_session.flush()
    db_session.add(MenuItem(id="m1", category_id="c1", name="Levrek", price=9.5))
    for oid, table, branch in (("o-7", "t7", "branch-a"), ("o-9", "t9", "branch-a2")):
        o = Order(id=oid, table_id=table, branch_id=branch)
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
    assert len(code) == 9 and created["device"]["branch_id"] == "branch-a"

    paired = await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": code.lower()})
    assert paired.status_code == 200 and paired.json()["kind"] == "kitchen"
    device = {"Authorization": f"Bearer {paired.json()['device_token']}"}
    # The code works once
    assert (await client.post("/api/devices/pair", json={"restaurant": SLUG, "code": code})).status_code == 400

    # A kitchen display can do kitchen things…
    me = (await client.get("/api/auth/me", headers=device)).json()
    assert me["is_device"] and me["role"] == "kitchen" and me["restaurant"]["slug"] == SLUG
    orders = (await client.get("/api/orders/", headers=device)).json()
    assert [o["id"] for o in orders["items"]] == ["o-7"]  # its own branch only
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


# =========================================================================== invites
@pytest.mark.asyncio
async def test_invite_a_new_person(client: AsyncClient, place):
    link = (await client.post("/api/invites/", headers=OWNER, json={"email": "New@A.com", "role": "kitchen"})).json()
    token = link["url"].rsplit("/", 1)[1]
    preview = (await client.get(f"/api/invites/token/{token}")).json()
    assert preview == {
        "restaurant_name": "Restaurant A",
        "restaurant_slug": SLUG,
        "email": "new@a.com",
        "role": "kitchen",
        "has_account": False,
    }
    assert (
        await client.post(f"/api/invites/token/{token}/accept", json={"password": "Joining123!"})
    ).status_code == 400
    joined = await client.post(
        f"/api/invites/token/{token}/accept", json={"password": "Joining123!", "full_name": "Arta"}
    )
    assert joined.status_code == 200 and joined.json()["role"] == "kitchen"
    # The link works once; the person can now sign in normally
    assert (await client.get(f"/api/invites/token/{token}")).status_code == 404
    login = await client.post("/api/auth/login", json={"email": "new@a.com", "password": "Joining123!"})
    assert login.status_code == 200 and login.json()["restaurant_slug"] == SLUG
    assert (await client.get("/api/invites/", headers=OWNER)).json() == []


@pytest.mark.asyncio
async def test_invite_someone_who_works_at_another_restaurant(client: AsyncClient, place, db_session):
    """Their existing login is reused – never overwritten – and they pick a restaurant at sign-in."""
    other = TenantContext(restaurant_id="rest-b", slug="restaurant-b", default_branch_id="branch-b")
    await make_tenant(db_session, other)
    async with async_session_test() as db:
        db.info["tenant"] = other
        db.add(User(id="u-chef", email="chef@b.com", hashed_password=hash_password(PW), role="kitchen"))
        await db.commit()

    link = (await client.post("/api/invites/", headers=OWNER, json={"email": "chef@b.com", "role": "waiter"})).json()
    token = link["url"].rsplit("/", 1)[1]
    assert (await client.get(f"/api/invites/token/{token}")).json()["has_account"] is True
    wrong = await client.post(f"/api/invites/token/{token}/accept", json={"password": "NotMine123!", "full_name": "x"})
    assert wrong.status_code == 401
    joined = await client.post(f"/api/invites/token/{token}/accept", json={"password": PW})
    assert joined.status_code == 200 and joined.json()["restaurant_slug"] == SLUG

    for slug, role in ((SLUG, "waiter"), ("restaurant-b", "kitchen")):
        login = await client.post("/api/auth/login", json={"email": "chef@b.com", "password": PW, "restaurant": slug})
        assert (login.json()["restaurant_slug"], login.json()["role"]) == (slug, role)


@pytest.mark.asyncio
async def test_revoked_and_expired_invites_are_dead(client: AsyncClient, place):
    a = (await client.post("/api/invites/", headers=OWNER, json={"email": "a@x.com"})).json()
    b = (await client.post("/api/invites/", headers=OWNER, json={"email": "b@x.com"})).json()
    assert (await client.delete(f"/api/invites/{a['id']}", headers=OWNER)).status_code == 204
    async with async_session_test() as db:
        with system_scope():
            from app.models.tenant import Invite

            (await db.get(Invite, b["id"])).expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            await db.commit()
    for link in (a, b):
        token = link["url"].rsplit("/", 1)[1]
        assert (await client.get(f"/api/invites/token/{token}")).status_code == 404
        body = {"password": "Joining123!", "full_name": "x"}
        assert (await client.post(f"/api/invites/token/{token}/accept", json=body)).status_code == 404
    assert (await client.post("/api/invites/", headers=OWNER, json={"email": "waiter@a.com"})).status_code == 409


# =========================================================================== branches
@pytest.mark.asyncio
async def test_branch_limited_staff_only_see_their_branch(client: AsyncClient, place, db_session):
    membership = (await db_session.execute(select(Membership).where(Membership.user_id == "u-waiter"))).scalar_one()
    membership.branch_ids = ["branch-a2"]
    await db_session.commit()
    waiter = auth_for("u-waiter", "waiter")

    tables = (await client.get("/api/waiter/tables", headers=waiter)).json()
    assert [t["number"] for t in tables] == [9]
    orders = (await client.get("/api/orders/", headers=waiter)).json()["items"]
    assert [o["id"] for o in orders] == ["o-9"]
    assert (await client.get("/api/orders/o-7", headers=waiter)).status_code == 404
    assert (await client.get("/api/orders/", headers={**waiter, "X-Branch": "branch-a"})).status_code == 403
    # Owner sees both, and can narrow with the switcher
    assert len((await client.get("/api/orders/", headers=OWNER)).json()["items"]) == 2
    narrowed = (await client.get("/api/orders/", headers={**OWNER, "X-Branch": "branch-a2"})).json()["items"]
    assert [o["id"] for o in narrowed] == ["o-9"]
    assert (await client.get("/api/orders/", headers={**OWNER, "X-Branch": "no-such"})).status_code == 403
    # New rows land in the switched-to branch
    created = await client.post("/api/tables/?number=12", headers={**OWNER, "X-Branch": "branch-a2"})
    assert created.status_code == 200
    async with async_session_test() as db:
        db.info["tenant"] = TENANT_A
        assert (await db.get(Table, created.json()["id"])).branch_id == "branch-a2"


def test_branch_limited_sockets_only_get_their_branch_events():
    sub = Subscriber(restaurant_id="r", kind="staff", branch_ids=frozenset({"b2"}))
    everyone = Subscriber(restaurant_id="r", kind="staff")
    mine = {"restaurant_id": "r", "event": "order_created", "order": {"branch_id": "b2", "table_id": "t"}}
    theirs = {"restaurant_id": "r", "event": "order_created", "order": {"branch_id": "b1", "table_id": "t"}}
    whole_restaurant = {"restaurant_id": "r", "event": "staff_changed"}
    assert should_receive(sub, mine) and not should_receive(sub, theirs) and should_receive(sub, whole_restaurant)
    assert should_receive(everyone, theirs)


# =========================================================================== pause ordering
@pytest.mark.asyncio
async def test_paused_table_or_branch_refuses_guest_orders(client: AsyncClient, place):
    order = {"items": [{"menu_item_id": "m1"}]}
    key = {"X-Table-Key": "key-7"}

    await client.put("/api/manager/tables/t7/pause", headers=OWNER, json={"paused": True})
    assert (await client.get(f"/api/guest/{SLUG}/tables/7", headers=key)).json()["ordering_paused"] is True
    resp = await client.post(f"/api/guest/{SLUG}/tables/7/orders", headers=key, json=order)
    assert resp.status_code == 409 and resp.json()["detail"] == "ordering_paused"
    await client.put("/api/manager/tables/t7/pause", headers=OWNER, json={"paused": False})

    await client.put("/api/branches/branch-a/pause", headers=OWNER, json={"paused": True})
    assert (await client.post(f"/api/guest/{SLUG}/tables/7/orders", headers=key, json=order)).status_code == 409
    # The other branch keeps taking orders
    other = await client.post(f"/api/guest/{SLUG}/tables/9/orders", headers={"X-Table-Key": "key-9"}, json=order)
    assert other.status_code == 201
    await client.put("/api/branches/branch-a/pause", headers=OWNER, json={"paused": False})
    assert (await client.post(f"/api/guest/{SLUG}/tables/7/orders", headers=key, json=order)).status_code == 201


# =========================================================================== super-admin
@pytest.mark.asyncio
async def test_superadmin_signs_into_the_platform_not_a_restaurant(client: AsyncClient, place):
    async with async_session_test() as db:
        db.add(User(id="u-sa", email="ops@tablio.app", hashed_password=hash_password(PW), is_superadmin=True))
        await db.commit()
    login = (await client.post("/api/auth/login", json={"email": "ops@tablio.app", "password": PW})).json()
    assert (login["role"], login["restaurant_slug"]) == ("superadmin", "")
    sa = {"Authorization": f"Bearer {login['access_token']}"}
    listed = (await client.get("/api/platform/restaurants", headers=sa)).json()
    assert [r["slug"] for r in listed] == [SLUG] and listed[0]["orders"] == 2
    # A platform token opens no restaurant, and a restaurant token opens no platform
    assert (await client.get("/api/orders/", headers=sa)).status_code == 401
    assert (await client.get("/api/platform/restaurants", headers=OWNER)).status_code == 403
    refreshed = await client.post("/api/auth/refresh", json={"refresh_token": login["refresh_token"]})
    assert refreshed.status_code == 200 and refreshed.json()["role"] == "superadmin"
