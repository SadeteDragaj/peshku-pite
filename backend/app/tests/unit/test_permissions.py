"""The permission matrix, enforced by the API (hiding buttons is not security).

One test per row of the matrix in ``app.core.permissions``, each calling the real endpoints
as owner, manager, waiter and kitchen. ``test_every_api_route_has_a_policy`` fails when a
route under /api is added without declaring who may call it.
"""

import pytest
import pytest_asyncio
from fastapi.routing import APIRoute
from httpx import AsyncClient
from sqlalchemy import select

from app.core.deps import require_superadmin
from app.main import app
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem, OrderStatus
from app.models.table import Table
from app.models.tenant import Branch, Membership
from app.models.user import User
from app.tests.conftest import TENANT_A, auth_for

ROLES = ("owner", "manager", "waiter", "kitchen")


def H(role: str) -> dict:  # noqa: N802
    return auth_for(f"u-{role}", role)


@pytest_asyncio.fixture
async def crew(db_session):
    """Tenant A with one member per role, a second branch, a menu, two tables and orders.

    The manager works in branch A only ("own" branches); the owner in every branch.
    """
    db_session.add(Branch(id="branch-a2", name="Second", slug="second"))
    await db_session.flush()
    for role in ROLES:
        db_session.add(User(id=f"u-{role}", email=f"{role}@a.com", hashed_password="x", role=role, full_name=role))
    db_session.add_all(
        [
            Table(id="t1", number=1, assigned_waiter_id=None),
            Table(id="t9", number=9, branch_id="branch-a2"),
            MenuCategory(id="c1", name="Peshku"),
        ]
    )
    await db_session.flush()
    db_session.add(MenuItem(id="m1", category_id="c1", name="Levrek", price=9.5))
    await db_session.flush()
    manager = (await db_session.execute(select(Membership).where(Membership.user_id == "u-manager"))).scalar_one()
    manager.branch_ids = [TENANT_A.default_branch_id]
    await db_session.commit()


async def _order(db, oid: str, status: str, table: str = "t1", waiter: str | None = None, branch: str | None = None):
    o = Order(id=oid, table_id=table, status=status, waiter_id=waiter, branch_id=branch)
    o.items.append(OrderItem(menu_item_id="m1", name="Levrek", unit_price=9.5, subtotal=9.5))
    db.add(o)
    await db.commit()


def _allowed(code: int) -> bool:
    return 200 <= code < 300


# --------------------------------------------------------------------------- row 1
@pytest.mark.asyncio
async def test_row_view_branches(client: AsyncClient, crew):
    """Owner: every branch. Manager: their own. Waiter, kitchen: no."""
    owner = await client.get("/api/branches/", headers=H("owner"))
    assert owner.status_code == 200 and {b["id"] for b in owner.json()} == {"branch-a", "branch-a2"}
    manager = await client.get("/api/branches/", headers=H("manager"))
    assert manager.status_code == 200 and {b["id"] for b in manager.json()} == {"branch-a"}
    for role in ("waiter", "kitchen"):
        assert (await client.get("/api/branches/", headers=H(role))).status_code == 403

    # "Own" is enforced on the data too, not just the list
    tables = (await client.get("/api/manager/tables", headers=H("manager"))).json()
    assert [t["id"] for t in tables] == ["t1"]
    assert (
        await client.get("/api/manager/tables", headers={**H("manager"), "X-Branch": "branch-a2"})
    ).status_code == 403
    # The owner's branch switcher narrows to one branch
    switched = (await client.get("/api/manager/tables", headers={**H("owner"), "X-Branch": "branch-a2"})).json()
    assert [t["id"] for t in switched] == ["t9"]


# --------------------------------------------------------------------------- row 2
@pytest.mark.asyncio
@pytest.mark.parametrize("role,ok", [("owner", True), ("manager", True), ("waiter", False), ("kitchen", False)])
async def test_row_edit_menu_and_prices(client: AsyncClient, crew, role, ok):
    r1 = await client.patch("/api/menu/items/m1", headers=H(role), json={"price": 11})
    r2 = await client.post("/api/menu/categories", headers=H(role), json={"name": f"New {role}"})
    r3 = await client.delete("/api/menu/items/m1", headers=H(role))
    assert [_allowed(r.status_code) for r in (r1, r2, r3)] == [ok, ok, ok]
    if not ok:
        assert {r.status_code for r in (r1, r2, r3)} == {403}


# --------------------------------------------------------------------------- row 3
@pytest.mark.asyncio
@pytest.mark.parametrize("role,ok", [("owner", True), ("manager", True), ("waiter", False), ("kitchen", True)])
async def test_row_toggle_sold_out(client: AsyncClient, crew, role, ok):
    resp = await client.put("/api/menu/items/m1/availability", headers=H(role), json={"available": False})
    assert resp.status_code == (200 if ok else 403)
    if ok:
        assert resp.json()["available"] is False


# --------------------------------------------------------------------------- row 4
# role → which transitions it may make: (from, to) → allowed
STATUS_RULES = {
    "owner": {"prep": True, "ready": True, "served": True, "void": True},
    "manager": {"prep": True, "ready": True, "served": True, "void": True},
    "waiter": {"prep": False, "ready": False, "served": True, "void": False},
    "kitchen": {"prep": True, "ready": True, "served": False, "void": False},
}
TRANSITIONS = {
    "prep": (OrderStatus.PENDING, "preparing"),
    "ready": (OrderStatus.PREPARING, "ready"),
    "served": (OrderStatus.READY, "served"),
    "void": (OrderStatus.PENDING, "voided"),
}


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ROLES)
async def test_row_change_order_status(client: AsyncClient, crew, db_session, role):
    """Owner, manager: any. Waiter: served only. Kitchen: preparing / ready only."""
    for name, (start, target) in TRANSITIONS.items():
        await _order(db_session, f"o-{name}", start)
        resp = await client.patch(f"/api/orders/o-{name}/status", headers=H(role), json={"status": target})
        expected = 200 if STATUS_RULES[role][name] else 403
        assert resp.status_code == expected, (role, name, resp.text)

    # The waiter screen's own close/void buttons follow the same rule
    if role in ("owner", "manager", "waiter"):
        await _order(db_session, "o-close", OrderStatus.READY)
        await _order(db_session, "o-void-2", OrderStatus.PENDING)
        served = await client.post("/api/waiter/orders/o-close/close", headers=H(role), json={"void": False})
        voided = await client.post("/api/waiter/orders/o-void-2/close", headers=H(role), json={"void": True})
        assert served.status_code == 200
        assert voided.status_code == (200 if STATUS_RULES[role]["void"] else 403)


# --------------------------------------------------------------------------- row 5
@pytest.mark.asyncio
@pytest.mark.parametrize("role,ok", [("owner", True), ("manager", True), ("waiter", False), ("kitchen", False)])
async def test_row_reassign_tables_and_pause_orders(client: AsyncClient, crew, role, ok):
    calls = [
        await client.put("/api/manager/tables/t1/waiter", headers=H(role), json={"waiter_id": "u-waiter"}),
        await client.post("/api/waiter/tables/t1/transfer", headers=H(role), json={"target_waiter_id": "u-waiter"}),
        await client.put("/api/manager/tables/t1/pause", headers=H(role), json={"paused": True}),
        await client.put("/api/branches/branch-a/pause", headers=H(role), json={"paused": True}),
    ]
    assert [c.status_code for c in calls] == ([200] * 4 if ok else [403] * 4), [c.text for c in calls]


# --------------------------------------------------------------------------- row 6
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "role,full,own",
    [("owner", True, True), ("manager", True, True), ("waiter", False, True), ("kitchen", False, False)],
)
async def test_row_reports(client: AsyncClient, crew, db_session, role, full, own):
    """Owner, manager: all reports. Waiter: only their own day. Kitchen: none."""
    await _order(db_session, "o-mine", OrderStatus.SERVED, waiter="u-waiter")
    await _order(db_session, "o-theirs", OrderStatus.SERVED, waiter="u-manager")
    for path in ("/api/manager/summary", "/api/manager/reviews", "/api/analytics/daily-sales"):
        assert (await client.get(path, headers=H(role))).status_code == (200 if full else 403), path
    resp = await client.get("/api/waiter/me/summary", headers=H(role))
    assert resp.status_code == (200 if own else 403)
    if role == "waiter":
        assert resp.json()["orders"] == 1 and resp.json()["revenue"] == 9.5  # not the manager's order


# --------------------------------------------------------------------------- row 7
@pytest.mark.asyncio
async def test_row_staff_management(client: AsyncClient, crew):
    """Owner: anyone. Manager: waiters and kitchen only. Waiter, kitchen: no."""

    def new(role: str, n: str) -> dict:
        return {"email": f"{n}@a.com", "full_name": n, "password": "Strong123!", "role": role}

    # Owner may add any role
    for role in ROLES:
        resp = await client.post("/api/manager/staff", headers=H("owner"), json=new(role, f"o-{role}"))
        assert resp.status_code == 201, resp.text
    # Manager: waiter / kitchen yes, manager / owner no – direct, by invite, or by promotion
    for role in ("waiter", "kitchen"):
        assert (
            await client.post("/api/manager/staff", headers=H("manager"), json=new(role, f"m-{role}"))
        ).status_code == 201
        assert (
            await client.post("/api/invites/", headers=H("manager"), json={"email": f"i-{role}@a.com", "role": role})
        ).status_code == 201
    for role in ("manager", "owner"):
        assert (
            await client.post("/api/manager/staff", headers=H("manager"), json=new(role, f"m-{role}"))
        ).status_code == 403
        assert (
            await client.post("/api/invites/", headers=H("manager"), json={"email": f"i-{role}@a.com", "role": role})
        ).status_code == 403
        assert (
            await client.patch("/api/manager/staff/u-waiter", headers=H("manager"), json={"role": role})
        ).status_code == 403
    # …and can't edit or remove an owner or another manager
    assert (
        await client.patch("/api/manager/staff/u-owner", headers=H("manager"), json={"full_name": "x"})
    ).status_code == 403
    assert (await client.delete("/api/manager/staff/u-owner", headers=H("manager"))).status_code == 403
    # but can manage waiters
    assert (
        await client.patch("/api/manager/staff/u-waiter", headers=H("manager"), json={"role": "kitchen"})
    ).status_code == 200
    # Waiter and kitchen can't manage staff at all
    for role in ("waiter", "kitchen"):
        assert (await client.get("/api/manager/staff", headers=H(role))).status_code == 403
        assert (
            await client.post("/api/manager/staff", headers=H(role), json=new("waiter", f"x-{role}"))
        ).status_code == 403
        assert (await client.post("/api/invites/", headers=H(role), json={"email": "z@a.com"})).status_code == 403
    # A restaurant can't lose its owners by accident
    assert (
        await client.patch("/api/manager/staff/u-owner", headers=H("owner"), json={"role": "manager"})
    ).status_code == 400


# --------------------------------------------------------------------------- row 8
@pytest.mark.asyncio
@pytest.mark.parametrize("role,ok", [("owner", True), ("manager", False), ("waiter", False), ("kitchen", False)])
async def test_row_billing_branding_delete(client: AsyncClient, crew, role, ok):
    calls = [
        await client.get("/api/restaurant/billing", headers=H(role)),
        await client.put("/api/restaurant/branding", headers=H(role), json={"accent": "#C8F135"}),
        await client.post("/api/restaurant/deletion-request", headers=H(role), json={"confirm_slug": TENANT_A.slug}),
        await client.post("/api/branches/", headers=H(role), json={"name": "Third", "slug": "third"}),
    ]
    if ok:
        assert [c.status_code for c in calls] == [200, 200, 202, 201]
    else:
        assert [c.status_code for c in calls] == [403] * 4


# --------------------------------------------------------------------------- every route has a policy
PUBLIC = {  # no staff role involved: guests, sign-in, one-time codes and links
    "/api/auth/login",
    "/api/auth/refresh",
    "/api/auth/me",  # any signed-in member, about themselves
    "/api/devices/pair",
    "/api/invites/token/{token}",
    "/api/invites/token/{token}/accept",
    "/api/onboarding/slug",  # anyone may check a slug and sign up a new restaurant
    "/api/onboarding/signup",
    "/api/demo",  # the sales demo – only ever signs in to the is_demo restaurant
    "/api/demo/login",
}


def _calls(dependant) -> list:
    out = []
    for dep in dependant.dependencies:
        out.append(dep.call)
        out.extend(_calls(dep))
    return out


def test_every_api_route_has_a_policy():
    missing = []
    for route in app.routes:
        if not isinstance(route, APIRoute) or not route.path.startswith("/api"):
            continue
        if route.path.startswith("/api/guest") or route.path in PUBLIC:
            continue
        calls = _calls(route.dependant)
        if not any(getattr(c, "perms", None) for c in calls) and require_superadmin not in calls:
            missing.append((sorted(route.methods), route.path))
    assert not missing, f"Routes without require(Perm…): {missing}"
