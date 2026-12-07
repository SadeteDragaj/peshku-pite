"""Phase 8 – the sales demo: "Tablio Demo Restaurant", 30 days of history, a demo login per role,
nightly reset / "Reset now", no billing or email, and "Create restaurant from demo"."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.core.tenant import system_scope, tenant_scope
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderStatus
from app.models.service import Feedback, RequestKind, RequestStatus, ServiceRequest, TabClosure
from app.models.table import Table
from app.models.tenant import Restaurant
from app.models.user import User
from app.schemas.menu import ALLERGENS
from app.services import demo, mailer
from app.tests.conftest import TENANT_A, async_session_test, auth_for

SA = {"Authorization": "Bearer " + create_access_token({"sub": "u-sa", "sa": True, "role": "superadmin"})}
NOW = datetime(2026, 12, 4, 19, 30, tzinfo=timezone.utc)  # a Friday evening in Prishtina


@pytest.fixture
async def demo_restaurant(db_session):
    async with async_session_test() as db:
        restaurant = await demo.ensure_demo(db, now=NOW, days=6)
        return restaurant.id


async def _count(model, *where, ctx=None) -> int:
    async with async_session_test() as db:
        with system_scope():
            q = select(func.count(model.id)).where(*where)
            if ctx:
                q = q.where(model.restaurant_id == ctx)
            return (await db.execute(q)).scalar_one()


async def _login(client: AsyncClient, role: str) -> dict:
    res = await client.post("/api/demo/login", json={"role": role})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}", "X-Restaurant": demo.DEMO_SLUG}


# --------------------------------------------------------------------------- the restaurant
@pytest.mark.asyncio
async def test_demo_restaurant_has_the_albanian_menu_floor_and_staff(client: AsyncClient, demo_restaurant):
    async with async_session_test() as db:
        r = await db.get(Restaurant, demo_restaurant)
        assert (r.slug, r.name, r.is_demo, r.status, r.plan) == (
            "tablio-demo",
            "Tablio Demo Restaurant",
            True,
            "active",
            "pro",
        )
        with tenant_scope(demo.ctx_for(r)):
            cats = (await db.execute(select(MenuCategory).order_by(MenuCategory.sort_order))).scalars().all()
            items = (await db.execute(select(MenuItem))).scalars().all()
            tables = (await db.execute(select(Table).order_by(Table.number))).scalars().all()
    assert [c.name for c in cats] == ["Mëngjes", "Sallata", "Pica", "Zgara", "Peshk", "Ëmbëlsira", "Pije"]
    assert len(items) >= 35
    for i in items:
        assert i.price > 0 and i.description and i.name_en and i.description_en
        assert set(i.allergens) <= set(ALLERGENS)
    drinks = next(c.id for c in cats if c.name == "Pije")
    assert {i.station for i in items if i.category_id == drinks} == {"bar"}
    assert [t.number for t in tables] == list(range(1, 15))
    info = (await client.get("/api/demo")).json()
    assert [r["role"] for r in info["roles"]] == ["owner", "manager", "waiter", "kitchen"]
    assert info["guest_path"].startswith("/tablio-demo/t/7?key=")


@pytest.mark.asyncio
async def test_history_is_spread_over_the_days_with_lunch_and_dinner_peaks(demo_restaurant):
    tz = ZoneInfo(demo.TZ)
    async with async_session_test() as db:
        r = await db.get(Restaurant, demo_restaurant)
        with tenant_scope(demo.ctx_for(r)):
            orders = (await db.execute(select(Order))).scalars().all()
            closures = (await db.execute(select(func.count(TabClosure.id)))).scalar_one()
            ratings = (await db.execute(select(Feedback.rating))).scalars().all()
    days = {o.created_at.replace(tzinfo=timezone.utc).astimezone(tz).date() for o in orders}
    assert len(days) == 7  # 6 days back + today
    hours = [o.created_at.replace(tzinfo=timezone.utc).astimezone(tz).hour for o in orders if o.status == "served"]
    lunch = sum(12 <= h < 16 for h in hours)
    dinner = sum(18 <= h < 23 for h in hours)
    night = sum(h < 8 for h in hours)
    assert lunch > night and dinner > night and night == 0
    assert closures > 100 and ratings and sum(ratings) / len(ratings) > 4
    voided = sum(o.status == OrderStatus.VOIDED for o in orders)
    assert 0 < voided < len(orders) * 0.06


@pytest.mark.asyncio
async def test_some_tables_are_busy_right_now_and_table_7_is_free(client: AsyncClient, demo_restaurant):
    hdr = await _login(client, "waiter")
    floor = {t["number"]: t for t in (await client.get("/api/waiter/floor", headers=hdr)).json()}
    assert floor[7]["state"] == "free"
    assert floor[3]["state"] != "free"
    assert floor[10]["state"] == "bill"
    kitchen = await _login(client, "kitchen")
    open_orders = (await client.get("/api/orders/?status=pending", headers=kitchen)).json()
    assert len(open_orders) >= 1


@pytest.mark.asyncio
async def test_reports_look_alive(client: AsyncClient, demo_restaurant):
    owner = await _login(client, "owner")
    rep = await client.get("/api/manager/reports?period=week&day=2026-12-03", headers=owner)
    assert rep.status_code == 200
    assert rep.json()["totals"]["revenue"] > 500


# --------------------------------------------------------------------------- logins
@pytest.mark.asyncio
async def test_one_demo_login_per_role_only_into_the_demo(client: AsyncClient, demo_restaurant):
    for role in ("owner", "manager", "waiter", "kitchen"):
        hdr = await _login(client, role)
        me = (await client.get("/api/auth/me", headers=hdr)).json()
        assert (me["role"], me["restaurant"]["slug"], me["restaurant"]["is_demo"]) == (role, "tablio-demo", True)
        other = {**hdr, "X-Restaurant": TENANT_A.slug}
        assert (await client.get("/api/orders/", headers=other)).status_code == 403
    assert (await client.post("/api/demo/login", json={"role": "superadmin"})).status_code == 422
    # Nobody can sign in to the demo accounts with a password
    res = await client.post("/api/auth/login", json={"email": "owner@demo.tablio.app", "password": ""})
    assert res.status_code in (401, 422)


@pytest.mark.asyncio
async def test_no_demo_no_logins(client: AsyncClient):
    assert (await client.get("/api/demo")).status_code == 404
    assert (await client.post("/api/demo/login", json={"role": "owner"})).status_code == 404


@pytest.mark.asyncio
async def test_the_guest_tablet_of_the_tour_table_works(client: AsyncClient, demo_restaurant):
    path = (await client.get("/api/demo")).json()["guest_path"]
    key = path.split("key=")[1]
    res = await client.get("/api/guest/tablio-demo/tables/7", headers={"X-Table-Key": key})
    assert res.status_code == 200
    # Table links: the demo hands them out, a real restaurant doesn't (outside DEMO_MODE)
    assert (await client.get("/api/guest/tablio-demo/demo/tables")).status_code == 200
    assert (await client.get(f"/api/guest/{TENANT_A.slug}/demo/tables")).status_code == 404


@pytest.mark.asyncio
async def test_visitors_cant_change_staff_billing_or_branches(client: AsyncClient, demo_restaurant):
    owner = await _login(client, "owner")
    res = await client.post("/api/invites/", headers=owner, json={"email": "someone@real.com", "role": "waiter"})
    assert res.status_code == 403 and res.json()["detail"] == "demo_read_only"
    staff = (await client.get("/api/manager/staff", headers=owner)).json()
    assert len(staff) >= 4  # reading is fine
    waiter_id = demo.person_id("waiter")
    res = await client.patch(f"/api/manager/staff/{waiter_id}", headers=owner, json={"password": "Taken0ver!"})
    assert res.status_code == 403
    res = await client.post("/api/restaurant/deletion-request", headers=owner, json={"confirm_slug": "tablio-demo"})
    assert res.status_code == 403
    # …but they can play with the menu (rebuilt tonight)
    res = await client.post("/api/menu/categories", headers=owner, json={"name": "Provë"})
    assert res.status_code == 201


# --------------------------------------------------------------------------- reset
@pytest.mark.asyncio
async def test_reset_restores_the_demo_and_touches_nothing_else(client: AsyncClient, db_session, demo_restaurant):
    db_session.add(User(id="a-owner", email="a@a.al", hashed_password=hash_password("x"), role="owner"))
    db_session.add(Table(id="a-t1", number=1))
    await db_session.flush()
    db_session.add(Order(table_id="a-t1"))
    db_session.add(MenuCategory(name="A's own"))
    await db_session.commit()
    owner = await _login(client, "owner")
    await client.post("/api/menu/categories", headers=owner, json={"name": "Graffiti"})
    await client.put("/api/restaurant/branding", headers=owner, json={"display_name": "Hacked", "accent": "#1B4D8C"})
    a_before = (await _count(Order, ctx=TENANT_A.restaurant_id), await _count(MenuCategory, ctx=TENANT_A.restaurant_id))

    async with async_session_test() as db:
        r = await db.get(Restaurant, demo_restaurant)
        result = await demo.reset_demo(db, r, now=NOW + timedelta(days=1), days=3)
    assert result["orders"] > 0
    cats = await _count(MenuCategory, MenuCategory.name == "Graffiti")
    assert cats == 0
    info = (await client.get("/api/guest/tablio-demo/restaurant")).json()
    assert info["branding"]["display_name"] == "Tablio Demo Restaurant" and info["theme"]["accent"] == "#C8F135"
    assert (
        await _count(Order, ctx=TENANT_A.restaurant_id),
        await _count(MenuCategory, ctx=TENANT_A.restaurant_id),
    ) == a_before
    # A demo token from before the reset still works (same people, same ids)
    assert (await client.get("/api/auth/me", headers=owner)).status_code == 200


@pytest.mark.asyncio
async def test_only_a_demo_restaurant_can_be_reset(db_session):
    a = await db_session.get(Restaurant, TENANT_A.restaurant_id)
    with pytest.raises(ValueError):
        await demo.reset_demo(db_session, a)


@pytest.mark.asyncio
async def test_nightly_reset_runs_once_a_night_after_the_hour(demo_restaurant):
    tz = ZoneInfo(demo.TZ)

    def local(day: int, hour: int) -> datetime:
        return datetime(2026, 12, day, hour, 0, tzinfo=tz).astimezone(timezone.utc)

    async def reset_at() -> str:
        async with async_session_test() as db:
            return (await db.get(Restaurant, demo_restaurant)).settings["demo"]["reset_at"]

    settings_days = settings.DEMO_HISTORY_DAYS
    settings.DEMO_HISTORY_DAYS = 2
    try:
        first = await reset_at()
        assert await demo.tick(async_session_test, now=local(5, settings.DEMO_RESET_HOUR - 1)) is False
        assert await demo.tick(async_session_test, now=local(5, settings.DEMO_RESET_HOUR)) is True
        assert await reset_at() != first
        assert await demo.tick(async_session_test, now=local(5, 23)) is False  # once a night
        assert await demo.tick(async_session_test, now=local(6, settings.DEMO_RESET_HOUR + 1)) is True
    finally:
        settings.DEMO_HISTORY_DAYS = settings_days


@pytest.mark.asyncio
async def test_tick_creates_the_demo_when_missing(monkeypatch):
    monkeypatch.setattr(settings, "DEMO_HISTORY_DAYS", 1)
    assert await demo.tick(async_session_test, now=NOW) is True
    async with async_session_test() as db:
        assert (await demo.get_demo(db)) is not None


# --------------------------------------------------------------------------- platform
@pytest.fixture
async def platform_admin():
    async with async_session_test() as db:
        db.add(User(id="u-sa", email="ops@tablio.app", hashed_password=hash_password("x"), is_superadmin=True))
        await db.commit()


@pytest.mark.asyncio
async def test_reset_now_from_the_console(client: AsyncClient, demo_restaurant, platform_admin, monkeypatch):
    monkeypatch.setattr(settings, "DEMO_HISTORY_DAYS", 2)
    assert (await client.post("/api/platform/demo/reset", headers=auth_for("x", "owner"))).status_code == 403
    res = await client.post("/api/platform/demo/reset", headers=SA)
    assert res.status_code == 200 and res.json()["orders"] > 0


@pytest.mark.asyncio
async def test_demo_never_emails_or_bills(client: AsyncClient, demo_restaurant, platform_admin):
    mailer.outbox.clear()
    res = await client.post(
        f"/api/platform/restaurants/{demo_restaurant}/support",
        headers=SA,
        json={"reason": "showing a prospect around", "minutes": 30},
    )
    assert res.status_code == 201 and res.json()["session"]["owners_notified"] is False
    assert len(mailer.outbox) == 0


@pytest.mark.asyncio
async def test_create_restaurant_from_demo_copies_the_menu_and_invites_the_owner(
    client: AsyncClient, demo_restaurant, platform_admin
):
    mailer.outbox.clear()
    res = await client.post(
        "/api/platform/restaurants/from-demo",
        headers=SA,
        json={
            "name": "Grill Dardania",
            "slug": "grill-dardania",
            "owner_name": "Blerta",
            "owner_email": "blerta@dardania.al",
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    demo_items = await _count(MenuItem, ctx=demo_restaurant)
    assert body["dishes"] == demo_items and body["owner_emailed"]
    assert mailer.outbox[-1].to == ["blerta@dardania.al"] and body["invite_url"] in mailer.outbox[-1].text

    token = body["invite_url"].rsplit("/", 1)[1]
    accepted = await client.post(
        f"/api/invites/token/{token}/accept", json={"password": "StrongPass1!", "full_name": "Blerta"}
    )
    assert accepted.status_code == 200 and accepted.json()["role"] == "owner"
    hdr = {"Authorization": f"Bearer {accepted.json()['access_token']}", "X-Restaurant": "grill-dardania"}
    status = (await client.get("/api/onboarding/status", headers=hdr)).json()
    assert status["live"] is False and status["step"] == 3
    assert status["checklist"]["categories"] == 7 and status["checklist"]["items"] == demo_items
    me = (await client.get("/api/auth/me", headers=hdr)).json()
    assert me["restaurant"]["status"] == "trial" and me["restaurant"]["is_demo"] is False
    # No sales, tables or staff came along – only the menu
    async with async_session_test() as db:
        new = (await db.execute(select(Restaurant).where(Restaurant.slug == "grill-dardania"))).scalar_one()
    assert await _count(Order, ctx=new.id) == 0 and await _count(Table, ctx=new.id) == 0
    assert (
        await _count(
            ServiceRequest,
            ServiceRequest.kind == RequestKind.BILL,
            ServiceRequest.status == RequestStatus.OPEN,
            ctx=new.id,
        )
        == 0
    )

    taken = await client.post(
        "/api/platform/restaurants/from-demo",
        headers=SA,
        json={"name": "Again", "slug": "grill-dardania", "owner_email": "x@y.al"},
    )
    assert taken.status_code == 409 and taken.json()["detail"]["suggestion"] == "grill-dardania-2"
