"""Tenant isolation: restaurant A's staff and guests can't read, list, change or delete ANY of
restaurant B's data, through any endpoint.

Both restaurants get the same shape of data (B's names carry ``B-SECRET``). Every staff
endpoint is called with A's admin token aimed at B's ids; reads must not leak B, writes must
fail and leave every B row exactly as it was. ``test_every_endpoint_is_covered`` fails when a
new route is added without an isolation case.
"""

from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.core.tenant import TenantContext, system_scope
from app.db.base import Base
from app.db.tenancy import TenantScoped
from app.main import app
from app.models.inventory import InventoryItem, InventoryTransaction, MenuItemIngredient
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem, OrderStatus
from app.models.service import Feedback, ServiceRequest
from app.models.table import Table
from app.models.tenant import Device, Invite, Restaurant, SupportSession, Zone
from app.models.user import User
from app.tests.conftest import TENANT_A, async_session_test, auth_for, make_tenant

TENANT_B = TenantContext(restaurant_id="rest-b", slug="restaurant-b", default_branch_id="branch-b")
SECRET = "B-SECRET"
PW = "StrongPass1!"


async def _populate(ctx: TenantContext, p: str, marker: str) -> None:
    async with async_session_test() as db:
        db.info["tenant"] = ctx
        for role in ("owner", "waiter", "kitchen"):
            db.add(
                User(
                    id=f"{p}-{role}",
                    email=f"{p}-{role}@x.com",
                    hashed_password=hash_password(PW),
                    role=role,
                    full_name=f"{marker} {role}",
                )
            )
        await db.flush()
        db.add_all(
            [
                Table(
                    id=f"{p}-t7",
                    number=7,
                    device_key=f"{p}-key",
                    session_id=f"{p}-tab",
                    assigned_waiter_id=f"{p}-waiter",
                    occupied=True,
                ),
                Table(id=f"{p}-t8", number=8, device_key=f"{p}-key8"),
                MenuCategory(id=f"{p}-cat", name=f"{marker} Peshku"),
                Zone(id=f"{p}-zone", name=f"{marker} Tarraca"),
                InventoryItem(id=f"{p}-inv", name=f"{marker} Kripë", quantity_on_hand=100),
            ]
        )
        await db.flush()
        db.add(MenuItem(id=f"{p}-item", category_id=f"{p}-cat", name=f"{marker} Levrek", price=9.5))
        await db.flush()
        for oid, status in ((f"{p}-o-new", OrderStatus.PENDING), (f"{p}-o-ready", OrderStatus.READY)):
            o = Order(
                id=oid, table_id=f"{p}-t7", session_id=f"{p}-tab", status=status, waiter_id=f"{p}-waiter", notes=marker
            )
            o.items.append(
                OrderItem(
                    id=f"{oid}-i", menu_item_id=f"{p}-item", name=f"{marker} Levrek", unit_price=9.5, subtotal=9.5
                )
            )
            db.add(o)
        db.add_all(
            [
                ServiceRequest(id=f"{p}-req", table_id=f"{p}-t7", kind="waiter"),
                Feedback(id=f"{p}-fb", table_id=f"{p}-t7", rating=5, comment=f"{marker} review"),
                MenuItemIngredient(
                    id=f"{p}-link", menu_item_id=f"{p}-item", inventory_item_id=f"{p}-inv", quantity_needed=1
                ),
                InventoryTransaction(
                    id=f"{p}-tx",
                    inventory_item_id=f"{p}-inv",
                    transaction_type="purchase",
                    quantity_change=5,
                    notes=marker,
                ),
                Device(
                    id=f"{p}-dev",
                    kind="kitchen",
                    name=f"{marker} display",
                    pairing_code_hash=f"{p}-code-hash",
                    pairing_expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
                ),
                SupportSession(
                    id=f"{p}-support",
                    admin_id=f"{p}-owner",
                    reason=f"{marker} printer help",
                    expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
                ),
                Invite(
                    id=f"{p}-invite",
                    email=f"{p}-new@x.com",
                    role="waiter",
                    token_hash=f"{p}-token-hash",
                    expires_at=datetime.now(timezone.utc) + timedelta(days=7),
                ),
            ]
        )
        await db.commit()


async def _snapshot_b() -> dict:
    """Every column of every row restaurant B owns, plus B's users."""
    snap: dict = {}
    async with async_session_test() as db:
        with system_scope():
            for mapper in Base.registry.mappers:
                cls = mapper.class_
                if not issubclass(cls, TenantScoped):
                    continue
                rows = (
                    (await db.execute(select(cls).where(cls.restaurant_id == TENANT_B.restaurant_id))).scalars().all()
                )
                snap[cls.__name__] = sorted(
                    (tuple((c.key, repr(getattr(r, c.key))) for c in mapper.column_attrs) for r in rows), key=repr
                )
            users = (await db.execute(select(User).where(User.id.like("b-%")))).scalars().all()
            snap["User"] = sorted((u.id, u.hashed_password, u.full_name, u.active) for u in users)
            b = await db.get(Restaurant, TENANT_B.restaurant_id)
            snap["Restaurant"] = (b.name, b.status, b.plan, repr(b.branding), repr(b.settings), repr(b.live_at))
    return snap


@pytest_asyncio.fixture
async def two(db_session):
    await make_tenant(db_session, TENANT_B, "Restaurant B")
    await _populate(TENANT_A, "a", "A-VISIBLE")
    await _populate(TENANT_B, "b", SECRET)
    return auth_for("a-owner", "owner")


# --------------------------------------------------------------------------- staff reads
READS = [
    "/api/auth/me",
    "/api/menu/categories",
    "/api/menu/categories/b-cat",
    "/api/menu/items",
    "/api/menu/items/b-item",
    "/api/orders/",
    "/api/orders/b-o-new",
    "/api/waiter/staff",
    "/api/waiter/tables",
    "/api/waiter/requests",
    "/api/inventory/items",
    "/api/inventory/items/b-inv",
    "/api/inventory/transactions",
    "/api/inventory/ingredients/b-item",
    "/api/analytics/daily-sales",
    "/api/tables/",
    "/api/tables/tablets",
    "/api/manager/summary",
    "/api/manager/staff",
    "/api/manager/tables",
    "/api/manager/reviews",
    "/api/waiter/me/summary",
    "/api/branches/",
    "/api/devices/",
    "/api/invites/",
    "/api/restaurant/billing",
    "/api/restaurant/settings",
    "/api/orders/completed",
    "/api/waiter/floor",
    "/api/manager/live",
    "/api/manager/reports?period=month",
    "/api/manager/reports/export?format=csv&period=month",
    "/api/tables/zones",
    "/api/restaurant/support-sessions",
    "/api/onboarding/status",
]

# Lists that must show A's own data – proves the reads above aren't vacuously empty
NON_EMPTY = {"/api/menu/items", "/api/orders/", "/api/waiter/tables", "/api/manager/staff", "/api/manager/reviews",
             "/api/inventory/items", "/api/tables/", "/api/branches/", "/api/devices/", "/api/invites/"}  # fmt: skip


@pytest.mark.asyncio
@pytest.mark.parametrize("path", READS)
async def test_reads_never_show_other_restaurant(client: AsyncClient, two, path):
    resp = await client.get(path, headers=two)
    assert resp.status_code in (200, 404), resp.text
    assert SECRET not in resp.text
    assert '"b-' not in resp.text and "b-key" not in resp.text
    if path in NON_EMPTY:
        assert resp.status_code == 200 and any(m in resp.text for m in ("A-VISIBLE", '"a-', '"branch-a"'))


# --------------------------------------------------------------------------- staff writes
WRITES = [
    ("PATCH", "/api/menu/categories/b-cat", {"name": "hacked"}),
    ("DELETE", "/api/menu/categories/b-cat", None),
    ("PATCH", "/api/menu/items/b-item", {"price": 0.01, "available": False}),
    ("DELETE", "/api/menu/items/b-item", None),
    ("POST", "/api/menu/items", {"category_id": "b-cat", "name": "x", "price": 1}),
    ("POST", "/api/orders/", {"table_id": "b-t7", "items": [{"menu_item_id": "a-item"}]}),
    ("POST", "/api/orders/", {"table_id": "a-t7", "items": [{"menu_item_id": "b-item"}]}),
    ("PATCH", "/api/orders/b-o-new/status", {"status": "preparing"}),
    ("POST", "/api/orders/b-o-ready/undo", None),
    ("PUT", "/api/orders/b-o-new/items/b-o-new-i/done", {"done": True}),
    ("PUT", "/api/orders/a-o-new/items/b-o-new-i/done", {"done": True}),
    ("POST", "/api/waiter/tables/b-t7/transfer", {"target_waiter_id": "a-waiter"}),
    ("POST", "/api/waiter/tables/a-t7/transfer", {"target_waiter_id": "b-waiter"}),
    ("POST", "/api/waiter/orders/b-o-new/split-bill", {"splits": [["b-o-new-i"], ["a-o-new-i"]]}),
    ("POST", "/api/waiter/orders/b-o-ready/close", {"void": False}),
    ("POST", "/api/waiter/orders/b-o-new/close", {"void": True}),
    ("POST", "/api/waiter/requests/b-req/done", {}),
    ("POST", "/api/waiter/tables/b-t7/clear", {}),
    ("POST", "/api/waiter/tables/b-t8/seat", None),
    ("POST", "/api/waiter/requests/b-req/ack", None),
    ("POST", "/api/waiter/orders/b-o-ready/pickup", None),
    ("POST", "/api/waiter/tables/b-t7/serve", None),
    ("POST", "/api/waiter/tables/b-t7/move", {"to_table_id": "a-t8"}),
    ("POST", "/api/waiter/tables/a-t7/move", {"to_table_id": "b-t8"}),
    ("POST", "/api/waiter/tables/b-t7/close", {"payment_method": "card"}),
    ("PATCH", "/api/inventory/items/b-inv", {"name": "hacked"}),
    ("DELETE", "/api/inventory/items/b-inv", None),
    (
        "POST",
        "/api/inventory/transactions",
        {"inventory_item_id": "b-inv", "transaction_type": "wastage", "quantity_change": -50},
    ),
    (
        "POST",
        "/api/inventory/ingredients",
        {"menu_item_id": "a-item", "inventory_item_id": "b-inv", "quantity_needed": 1},
    ),
    (
        "POST",
        "/api/inventory/ingredients",
        {"menu_item_id": "b-item", "inventory_item_id": "a-inv", "quantity_needed": 1},
    ),
    ("DELETE", "/api/inventory/ingredients/b-link", None),
    ("POST", "/api/tables/b-t7/rotate-key", None),
    ("PATCH", "/api/tables/b-t7", {"seats": 9, "number": 77}),
    ("DELETE", "/api/tables/b-t8", None),
    ("PATCH", "/api/tables/a-t8", {"zone_id": "b-zone"}),
    ("PATCH", "/api/tables/zones/b-zone", {"name": "hacked"}),
    ("DELETE", "/api/tables/zones/b-zone", None),
    ("GET", "/api/tables/b-t7/qr.svg?base=https://x.com", None),
    ("GET", "/api/tables/qr.pdf?base=https://x.com&table_ids=b-t7", None),
    ("PATCH", "/api/manager/staff/b-waiter", {"full_name": "hacked", "password": "Hacked123!", "active": False}),
    ("DELETE", "/api/manager/staff/b-owner", None),
    (
        "POST",
        "/api/manager/staff",
        {"email": "b-owner@x.com", "full_name": "Me", "password": "Takeover1!", "role": "owner"},
    ),
    ("PUT", "/api/manager/tables/b-t7/waiter", {"waiter_id": "a-waiter"}),
    ("PUT", "/api/manager/tables/a-t7/waiter", {"waiter_id": "b-waiter"}),
    ("PUT", "/api/menu/items/b-item/availability", {"available": False}),
    ("PUT", "/api/manager/tables/b-t7/pause", {"paused": True}),
    ("PUT", "/api/branches/branch-b/pause", {"paused": True}),
    ("POST", "/api/devices/", {"kind": "table", "table_id": "b-t7"}),
    ("POST", "/api/devices/", {"kind": "kitchen", "branch_id": "branch-b"}),
    ("POST", "/api/devices/b-dev/code", None),
    ("DELETE", "/api/devices/b-dev", None),
    ("DELETE", "/api/invites/b-invite", None),
    ("POST", "/api/invites/", {"email": "x@x.com", "role": "waiter", "branch_ids": ["branch-b"]}),
    ("POST", "/api/manager/staff", {"email": "y@x.com", "full_name": "Y", "password": "Strong123!", "branch_ids": ["branch-b"]}),
    ("PATCH", "/api/manager/staff/a-waiter", {"branch_ids": ["branch-b"]}),
    ("POST", "/api/restaurant/support-sessions/b-support/end", None),
    ("POST", "/api/tables/bulk", {"from_number": 50, "count": 2, "zone_id": "b-zone"}),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path,body", WRITES, ids=[f"{m} {p}" for m, p, _ in WRITES])
async def test_writes_never_touch_other_restaurant(client: AsyncClient, two, method, path, body):
    before = await _snapshot_b()
    kwargs = {"json": body} if body is not None else {}
    resp = await client.request(method, path, headers=two, **kwargs)
    assert resp.status_code in (400, 404, 409), f"{resp.status_code} {resp.text}"
    assert SECRET not in resp.text
    assert await _snapshot_b() == before


@pytest.mark.asyncio
async def test_same_names_and_table_numbers_per_restaurant(client: AsyncClient, two):
    """Uniqueness is per restaurant: A may use B's category name; both have table 7."""
    resp = await client.post("/api/menu/categories", headers=two, json={"name": f"{SECRET} Peshku"})
    assert resp.status_code == 201
    resp = await client.post("/api/tables/?number=8", headers=two)
    assert resp.status_code == 409  # A already has 8
    resp = await client.post("/api/tables/?number=9", headers=two)
    assert resp.status_code == 200 and resp.json()["number"] == 9


# --------------------------------------------------------------------------- guests
A, B = TENANT_A.slug, TENANT_B.slug


@pytest.mark.asyncio
async def test_guest_menu_and_restaurant_are_per_slug(client: AsyncClient, two):
    a_menu, b_menu = (await client.get(f"/api/guest/{A}/menu")).text, (await client.get(f"/api/guest/{B}/menu")).text
    assert "A-VISIBLE" in a_menu and SECRET not in a_menu
    assert SECRET in b_menu and "A-VISIBLE" not in b_menu
    info = (await client.get(f"/api/guest/{A}/restaurant")).json()
    assert info["slug"] == A and info["name"] == "Restaurant A"
    assert (await client.get("/api/guest/no-such-place/menu")).status_code == 404


@pytest.mark.asyncio
async def test_guest_table_key_only_works_in_its_restaurant(client: AsyncClient, two):
    a_key, b_key = {"X-Table-Key": "a-key"}, {"X-Table-Key": "b-key"}
    assert (await client.get(f"/api/guest/{A}/tables/7", headers=a_key)).status_code == 200
    for path in ("", "/tab", "/requests"):
        assert (await client.get(f"/api/guest/{A}/tables/7{path}", headers=b_key)).status_code == 401
    resp = await client.post(
        f"/api/guest/{A}/tables/7/orders", headers=b_key, json={"items": [{"menu_item_id": "a-item"}]}
    )
    assert resp.status_code == 401
    resp = await client.post(f"/api/guest/{A}/tables/7/feedback", headers=b_key, json={"rating": 1})
    assert resp.status_code == 401
    resp = await client.post(f"/api/guest/{A}/tables/7/requests", headers=b_key, json={"kind": "waiter"})
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_guest_cannot_order_or_cancel_across_restaurants(client: AsyncClient, two):
    before = await _snapshot_b()
    a_key = {"X-Table-Key": "a-key"}
    resp = await client.post(
        f"/api/guest/{A}/tables/7/orders", headers=a_key, json={"items": [{"menu_item_id": "b-item"}]}
    )
    assert resp.status_code == 404
    assert (await client.delete(f"/api/guest/{A}/tables/7/requests/b-req", headers=a_key)).status_code == 404
    tab = (await client.get(f"/api/guest/{A}/tables/7/tab", headers=a_key)).text
    assert SECRET not in tab and "A-VISIBLE" in tab
    # A basket on A's table 7 marks only A's table 7; A's key does nothing at B's table 7
    assert (await client.post(f"/api/guest/{A}/tables/7/activity", headers=a_key, json={"basket": 2})).status_code == 204
    assert (await client.post(f"/api/guest/{B}/tables/7/activity", headers=a_key, json={"basket": 2})).status_code in (
        401,
        403,
        404,
    )
    assert await _snapshot_b() == before


@pytest.mark.asyncio
async def test_guest_order_lands_in_its_restaurant(client: AsyncClient, two):
    resp = await client.post(
        f"/api/guest/{B}/tables/7/orders",
        headers={"X-Table-Key": "b-key"},
        json={"items": [{"menu_item_id": "b-item"}]},
    )
    assert resp.status_code == 201
    async with async_session_test() as db:
        with system_scope():
            order = await db.get(Order, resp.json()["id"])
            assert (order.restaurant_id, order.branch_id) == (TENANT_B.restaurant_id, TENANT_B.default_branch_id)
            assert {i.restaurant_id for i in order.items} == {TENANT_B.restaurant_id}
    # …and A's staff don't see it
    assert resp.json()["id"] not in (await client.get("/api/orders/", headers=two)).text


@pytest.mark.asyncio
async def test_demo_links_only_for_own_restaurant(client: AsyncClient, two, monkeypatch):
    monkeypatch.setattr(settings, "DEMO_MODE", True)
    text = (await client.get(f"/api/guest/{A}/demo/tables")).text
    assert "a-key" in text and "b-key" not in text and f"/{A}/t/7" in text


@pytest.mark.asyncio
async def test_suspended_restaurant_is_unavailable_to_guests(client: AsyncClient, two):
    async with async_session_test() as db:
        restaurant = await db.get(Restaurant, TENANT_B.restaurant_id)
        restaurant.status = "suspended"
        await db.commit()
    resp = await client.get(f"/api/guest/{B}/menu")
    assert resp.status_code == 403 and resp.json()["detail"] == "restaurant_unavailable"


@pytest.mark.asyncio
async def test_token_cannot_be_pointed_at_another_restaurant(client: AsyncClient, two):
    resp = await client.get("/api/orders/", headers={**two, "X-Restaurant": B})
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_owner_settings_touch_only_own_restaurant(client: AsyncClient, two):
    before = await _snapshot_b()
    resp = await client.put("/api/restaurant/branding", headers=two, json={"accent": "#112233"})
    assert resp.status_code == 200 and resp.json()["accent"] == "#112233"
    resp = await client.put("/api/restaurant/settings", headers=two, json={"kitchen_warn_min": 6})
    assert resp.status_code == 200 and resp.json()["kitchen_warn_min"] == 6
    resp = await client.post("/api/restaurant/deletion-request", headers=two, json={"confirm_slug": B})
    assert resp.status_code == 400  # B's name doesn't confirm A's deletion
    resp = await client.post("/api/restaurant/deletion-request", headers=two, json={"confirm_slug": A})
    assert resp.status_code == 202
    resp = await client.put("/api/onboarding/step", headers=two, json={"step": 5, "qr_downloaded": True})
    assert resp.status_code == 200 and resp.json()["checklist"]["qr_downloaded"]
    assert (await client.post("/api/onboarding/go-live", headers=two)).status_code == 200
    assert await _snapshot_b() == before


@pytest.mark.asyncio
async def test_pairing_code_only_works_in_its_restaurant(client: AsyncClient, two):
    """B's code typed into A's (or an unknown) pairing page does nothing."""
    from app.api.devices import _hash_code

    async with async_session_test() as db:
        with system_scope():
            dev = await db.get(Device, "b-dev")
            dev.pairing_code_hash = _hash_code("BBBB-CODE")
            await db.commit()
    before = await _snapshot_b()
    for slug in (A, "no-such-place"):
        resp = await client.post("/api/devices/pair", json={"restaurant": slug, "code": "BBBB-CODE"})
        assert resp.status_code == 400
    assert await _snapshot_b() == before
    resp = await client.post("/api/devices/pair", json={"restaurant": B, "code": "bbbb code"})
    assert resp.status_code == 200 and resp.json()["restaurant_slug"] == B


@pytest.mark.asyncio
async def test_invite_link_joins_only_its_restaurant(client: AsyncClient, two):
    from app.api.invites import _hash

    async with async_session_test() as db:
        with system_scope():
            (await db.get(Invite, "b-invite")).token_hash = _hash("b-token")
            await db.commit()
    preview = (await client.get("/api/invites/token/b-token")).json()
    assert preview["restaurant_slug"] == B
    resp = await client.post("/api/invites/token/b-token/accept", json={"password": "Joining123!", "full_name": "N"})
    assert resp.status_code == 200 and resp.json()["restaurant_slug"] == B
    # The new member's token doesn't open A
    hdr = {"Authorization": f"Bearer {resp.json()['access_token']}", "X-Restaurant": A}
    assert (await client.get("/api/orders/", headers=hdr)).status_code == 403


# --------------------------------------------------------------------------- coverage
GUEST_TESTED = {
    ("GET", "/api/guest/{slug}/restaurant"),
    ("GET", "/api/guest/{slug}/demo/tables"),
    ("GET", "/api/guest/{slug}/menu"),
    ("GET", "/api/guest/{slug}/tables/{number}"),
    ("POST", "/api/guest/{slug}/tables/{number}/orders"),
    ("GET", "/api/guest/{slug}/tables/{number}/tab"),
    ("GET", "/api/guest/{slug}/tables/{number}/requests"),
    ("POST", "/api/guest/{slug}/tables/{number}/requests"),
    ("DELETE", "/api/guest/{slug}/tables/{number}/requests/{request_id}"),
    ("POST", "/api/guest/{slug}/tables/{number}/feedback"),
    ("POST", "/api/guest/{slug}/tables/{number}/activity"),
}
NOT_TENANT_DATA = {
    ("POST", "/api/auth/login"),  # test_auth
    ("POST", "/api/auth/refresh"),
    ("GET", "/api/platform/me"),  # test_roles: platform only
    ("GET", "/api/platform/restaurants"),
    # Super-admin only; each one binds the request to the restaurant it names – test_platform.py
    ("GET", "/api/platform/plans"),
    ("GET", "/api/platform/metrics"),
    ("POST", "/api/platform/demo/reset"),  # only ever the is_demo restaurant (test_demo)
    ("POST", "/api/platform/restaurants/from-demo"),  # copies into a brand-new tenant (test_demo)
    ("GET", "/api/platform/restaurants/{restaurant_id}"),
    ("PUT", "/api/platform/restaurants/{restaurant_id}/plan"),
    ("POST", "/api/platform/restaurants/{restaurant_id}/trial"),
    ("POST", "/api/platform/restaurants/{restaurant_id}/suspend"),
    ("POST", "/api/platform/restaurants/{restaurant_id}/reactivate"),
    ("POST", "/api/platform/restaurants/{restaurant_id}/support"),
    ("POST", "/api/platform/restaurants/{restaurant_id}/support/{session_id}/end"),
}
PUBLIC_TESTED = {  # no login; the code / token names the restaurant – tests below
    ("POST", "/api/devices/pair"),
    ("GET", "/api/invites/token/{token}"),
    ("POST", "/api/invites/token/{token}/accept"),
    # sign-up creates a brand-new restaurant; the slug check reads only whether a slug is free
    ("GET", "/api/onboarding/slug"),
    ("POST", "/api/onboarding/signup"),
    ("GET", "/api/demo"),  # test_demo
    ("POST", "/api/demo/login"),  # test_demo: signs in to the demo only
}
CREATES_OWN_ROWS = {  # only ever create rows in the caller's restaurant (auto-stamped)
    ("POST", "/api/menu/categories"),
    ("POST", "/api/inventory/items"),
    ("POST", "/api/tables/"),
    ("POST", "/api/tables/zones"),
    ("POST", "/api/branches/"),
    ("POST", "/api/invites/"),
    # files go under the caller's own restaurant prefix – test_theming.py checks the path
    ("POST", "/api/media/{kind}"),
}
OWN_RESTAURANT_ONLY = {  # act on the caller's own restaurant row – test_owner_settings_touch_only_own_restaurant
    ("PUT", "/api/restaurant/branding"),
    ("POST", "/api/restaurant/deletion-request"),
    ("PUT", "/api/restaurant/settings"),
    ("PUT", "/api/onboarding/step"),
    ("POST", "/api/onboarding/go-live"),
}


def _template(path: str) -> str:
    """'/api/menu/items/b-item' → matches '/api/menu/items/{item_id}'."""
    return path


def test_every_endpoint_is_covered():
    import re

    covered = set(GUEST_TESTED) | NOT_TENANT_DATA | CREATES_OWN_ROWS | PUBLIC_TESTED | OWN_RESTAURANT_ONLY
    concrete = [("GET", p.split("?")[0]) for p in READS] + [(m, p.split("?")[0]) for m, p, _ in WRITES]
    missing = []
    for path, ops in app.openapi()["paths"].items():
        pattern = re.compile("^" + re.sub(r"\{[^}]+\}", "[^/]+", path) + "$")
        for method in ops:
            key = (method.upper(), path)
            if key in covered:
                continue
            if not any(m == key[0] and pattern.match(p) for m, p in concrete):
                missing.append(key)
    assert not missing, f"Add isolation cases for: {missing}"
