"""Phase 7 – super-admin: restaurant list, platform metrics, plan / trial / suspension, and
time-limited, audited support access that emails the owners."""

from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import settings
from app.core.security import create_access_token, hash_password
from app.core.tenant import TenantContext, system_scope
from app.models.order import Order
from app.models.table import Table
from app.models.tenant import AuditLog, Restaurant, SupportSession
from app.models.user import User
from app.services import billing, mailer
from app.tests.conftest import TENANT_A, async_session_test, auth_for, make_tenant

TENANT_B = TenantContext(restaurant_id="rest-b", slug="furra-b", default_branch_id="branch-b")
B = TENANT_B.restaurant_id
SA = {"Authorization": "Bearer " + create_access_token({"sub": "u-sa", "sa": True, "role": "superadmin"})}
OWNER_A = auth_for("a-owner", "owner")
OWNER_B = auth_for("b-owner", "owner", TENANT_B)


@pytest.fixture
async def world(db_session):
    """A (active, Pro, 3 orders), B (trial, 1 order this month, 1 last month), a demo restaurant
    and a platform admin."""
    mailer.outbox.clear()
    a = await db_session.get(Restaurant, TENANT_A.restaurant_id)
    a.plan = "pro"
    async with async_session_test() as platform_db:  # not bound to a restaurant: no membership
        platform_db.add(User(id="u-sa", email="ops@tablio.app", hashed_password=hash_password("x"), is_superadmin=True))
        await platform_db.commit()
    db_session.add(User(id="a-owner", email="owner@a.al", hashed_password="x", role="owner"))
    db_session.add(Table(id="a-t1", number=1))
    await db_session.flush()
    db_session.add_all([Order(table_id="a-t1") for _ in range(3)])
    await db_session.commit()

    await make_tenant(db_session, TENANT_B, "Furra B")
    now = datetime.now(timezone.utc)
    async with async_session_test() as db:
        db.info["tenant"] = TENANT_B
        r = await db.get(Restaurant, B)
        r.status, r.plan, r.trial_ends_at = "trial", "starter", now + timedelta(days=3)
        db.add(User(id="b-owner", email="owner@b.al", hashed_password="x", role="owner"))
        db.add(Table(id="b-t1", number=1))
        await db.flush()
        db.add(Order(table_id="b-t1"))
        db.add(Order(table_id="b-t1", created_at=now.replace(day=1) - timedelta(days=2)))  # last month
        await db.commit()
        with system_scope():
            db.add(
                Restaurant(
                    id="rest-demo", name="Demo", slug="tablio-demo", status="active", plan="business", is_demo=True
                )
            )
            await db.commit()


async def _b_audit() -> list[str]:
    async with async_session_test() as db, _system():
        return list(
            (await db.execute(select(AuditLog.action).where(AuditLog.restaurant_id == B).order_by(AuditLog.created_at)))
            .scalars()
            .all()
        )


class _system:
    def __enter__(self):
        self._cm = system_scope()
        return self._cm.__enter__()

    def __exit__(self, *exc):
        return self._cm.__exit__(*exc)

    async def __aenter__(self):
        return self.__enter__()

    async def __aexit__(self, *exc):
        return self.__exit__(*exc)


# --------------------------------------------------------------------------- access
@pytest.mark.asyncio
async def test_only_platform_admins_get_in(client: AsyncClient, world):
    paths = ["/api/platform/restaurants", "/api/platform/metrics", f"/api/platform/restaurants/{B}"]
    for path in paths:
        assert (await client.get(path, headers=OWNER_A)).status_code == 403
        assert (await client.get(path)).status_code in (401, 403)
        assert (await client.get(path, headers=SA)).status_code == 200
    res = await client.post(f"/api/platform/restaurants/{B}/suspend", headers=OWNER_A, json={"reason": "not mine"})
    assert res.status_code == 403


# --------------------------------------------------------------------------- list & metrics
@pytest.mark.asyncio
async def test_list_shows_plan_status_orders_this_month_and_last_activity(client: AsyncClient, world):
    rows = {r["slug"]: r for r in (await client.get("/api/platform/restaurants", headers=SA)).json()}
    a, b = rows[settings.LEGACY_TENANT_SLUG], rows["furra-b"]
    assert (a["plan"], a["status"], a["orders"], a["orders_month"], a["mrr"]) == ("pro", "active", 3, 3, 59)
    assert (b["plan"], b["status"], b["orders"], b["orders_month"], b["mrr"]) == ("starter", "trial", 2, 1, 0)
    assert a["owner_email"] == "owner@a.al" and b["owner_email"] == "owner@b.al"
    assert a["last_activity_at"] and b["last_activity_at"]
    assert rows["tablio-demo"]["is_demo"] and rows["tablio-demo"]["mrr"] == 0


@pytest.mark.asyncio
async def test_metrics_count_real_restaurants_and_mrr_from_plans(client: AsyncClient, world):
    m = (await client.get("/api/platform/metrics", headers=SA)).json()
    assert (m["active_tenants"], m["paying_tenants"], m["trial_tenants"], m["suspended_tenants"]) == (2, 1, 1, 0)
    assert (m["total_orders"], m["orders_month"], m["mrr"]) == (5, 4, 59)  # demo excluded
    assert m["by_plan"] == {"pro": 1, "starter": 1}
    assert [p["key"] for p in (await client.get("/api/platform/plans", headers=SA)).json()] == [
        "starter",
        "pro",
        "business",
    ]


@pytest.mark.asyncio
async def test_detail_has_owners_plan_and_audit(client: AsyncClient, world):
    d = (await client.get(f"/api/platform/restaurants/{B}", headers=SA)).json()
    assert d["slug"] == "furra-b" and d["plan_info"]["monthly_eur"] == 29
    assert [o["email"] for o in d["owners"]] == ["owner@b.al"]
    assert (await client.get("/api/platform/restaurants/nope", headers=SA)).status_code == 404


# --------------------------------------------------------------------------- plan, trial, suspension
@pytest.mark.asyncio
async def test_plan_change_goes_through_the_billing_hook_and_is_audited(client: AsyncClient, world, monkeypatch):
    seen = []

    class Recorder:
        name = "test"

        async def on_change(self, restaurant, change):
            seen.append((restaurant.slug, change.action, change.plan, change.status))

    monkeypatch.setitem(billing._PROVIDERS, "none", Recorder())
    res = await client.put(f"/api/platform/restaurants/{B}/plan", headers=SA, json={"plan": "pro", "status": "active"})
    assert res.status_code == 200 and (res.json()["plan"], res.json()["status"], res.json()["mrr"]) == (
        "pro",
        "active",
        59,
    )
    assert seen == [("furra-b", "plan_changed", "pro", "active")]
    assert "billing_plan_changed" in await _b_audit()
    assert (
        await client.put(f"/api/platform/restaurants/{B}/plan", headers=SA, json={"plan": "gold"})
    ).status_code == 422
    # Demo restaurants never reach the provider
    await client.put("/api/platform/restaurants/rest-demo/plan", headers=SA, json={"plan": "pro"})
    assert len(seen) == 1


@pytest.mark.asyncio
async def test_trial_is_extended_from_its_current_end(client: AsyncClient, world):
    before = (await client.get(f"/api/platform/restaurants/{B}", headers=SA)).json()["trial_ends_at"]
    res = await client.post(f"/api/platform/restaurants/{B}/trial", headers=SA, json={"days": 10})
    after = res.json()["trial_ends_at"]
    gained = datetime.fromisoformat(after.replace("Z", "")[:19]) - datetime.fromisoformat(before.replace("Z", "")[:19])
    assert res.status_code == 200 and gained == timedelta(days=10)
    # A paying restaurant has no trial to extend
    res = await client.post(f"/api/platform/restaurants/{TENANT_A.restaurant_id}/trial", headers=SA, json={"days": 5})
    assert res.status_code == 409


@pytest.mark.asyncio
async def test_suspension_stops_guests_and_staff_and_reactivation_restores_the_status(client: AsyncClient, world):
    res = await client.post(f"/api/platform/restaurants/{B}/suspend", headers=SA, json={"reason": "unpaid invoice"})
    assert res.status_code == 200 and res.json()["status"] == "suspended"
    assert (await client.get("/api/guest/furra-b/menu")).status_code == 403
    staff = await client.get("/api/menu/items", headers=OWNER_B)
    assert staff.status_code == 403 and staff.json()["detail"] == "restaurant_suspended"
    me = await client.get("/api/auth/me", headers=OWNER_B)  # they can still see why
    assert me.status_code == 200 and me.json()["restaurant"]["status"] == "suspended"
    assert (await client.get("/api/menu/items", headers=OWNER_A)).status_code == 200  # A is untouched
    assert (
        await client.post(f"/api/platform/restaurants/{B}/suspend", headers=SA, json={"reason": "again!"})
    ).status_code == 409

    res = await client.post(f"/api/platform/restaurants/{B}/reactivate", headers=SA)
    assert res.status_code == 200 and res.json()["status"] == "trial"  # what it was before
    assert (await client.get("/api/menu/items", headers=OWNER_B)).status_code == 200
    audit = await _b_audit()
    assert "billing_suspended" in audit and "billing_reactivated" in audit


# --------------------------------------------------------------------------- support access
async def _support(client: AsyncClient, minutes: int = 30) -> dict:
    res = await client.post(
        f"/api/platform/restaurants/{B}/support",
        headers=SA,
        json={"reason": "Owner asked for help with the menu", "minutes": minutes},
    )
    assert res.status_code == 201, res.text
    return res.json()


@pytest.mark.asyncio
async def test_support_access_is_time_limited_emails_owners_and_audits_changes(client: AsyncClient, world):
    grant = await _support(client)
    assert grant["restaurant_slug"] == "furra-b" and grant["session"]["active"] and grant["session"]["owners_notified"]
    mail = mailer.outbox[-1]
    assert mail.to == ["owner@b.al"] and "Owner asked for help" in mail.text and "ops@tablio.app" in mail.text

    sup = {"Authorization": f"Bearer {grant['access_token']}", "X-Restaurant": "furra-b"}
    me = (await client.get("/api/auth/me", headers=sup)).json()
    assert me["role"] == "owner" and me["email"] == "ops@tablio.app" and me["support_until"]
    assert (await client.get("/api/menu/items", headers=sup)).status_code == 200
    assert (await client.post("/api/menu/categories", headers=sup, json={"name": "Byrek"})).status_code == 201
    # Never on someone else's behalf
    res = await client.post("/api/restaurant/deletion-request", headers=sup, json={"confirm_slug": "furra-b"})
    assert res.status_code == 403
    # Only this restaurant
    hdr_a = {**sup, "X-Restaurant": TENANT_A.slug}
    assert (await client.get("/api/menu/items", headers=hdr_a)).status_code == 403

    audit = await _b_audit()
    assert audit[0] == "support_access_started" and audit.count("support_request") == 2

    # Ended by the admin: the token stops working at once
    res = await client.post(f"/api/platform/restaurants/{B}/support/{grant['session']['id']}/end", headers=SA)
    assert res.status_code == 200 and not res.json()["active"]
    res = await client.get("/api/menu/items", headers=sup)
    assert res.status_code == 401 and res.json()["detail"] == "support_access_ended"


@pytest.mark.asyncio
async def test_owner_sees_and_ends_support_access(client: AsyncClient, world):
    grant = await _support(client)
    sessions = (await client.get("/api/restaurant/support-sessions", headers=OWNER_B)).json()
    assert [s["admin_email"] for s in sessions] == ["ops@tablio.app"] and sessions[0]["active"]
    assert (await client.get("/api/restaurant/support-sessions", headers=OWNER_A)).json() == []
    res = await client.post(f"/api/restaurant/support-sessions/{grant['session']['id']}/end", headers=OWNER_B)
    assert res.status_code == 200 and not res.json()["active"]
    sup = {"Authorization": f"Bearer {grant['access_token']}"}
    assert (await client.get("/api/auth/me", headers=sup)).status_code == 401


@pytest.mark.asyncio
async def test_support_access_expires_and_has_a_maximum(client: AsyncClient, world):
    grant = await _support(client)
    async with async_session_test() as db:
        db.info["tenant"] = TENANT_B
        s = await db.get(SupportSession, grant["session"]["id"])
        s.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        await db.commit()
    sup = {"Authorization": f"Bearer {grant['access_token']}"}
    assert (await client.get("/api/auth/me", headers=sup)).status_code == 401
    res = await client.post(
        f"/api/platform/restaurants/{B}/support",
        headers=SA,
        json={"reason": "a long enough reason", "minutes": settings.SUPPORT_MAX_MINUTES + 1},
    )
    assert res.status_code == 422
    res = await client.post(f"/api/platform/restaurants/{B}/support", headers=SA, json={"reason": "short"})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_support_works_on_a_suspended_restaurant(client: AsyncClient, world):
    await client.post(f"/api/platform/restaurants/{B}/suspend", headers=SA, json={"reason": "unpaid invoice"})
    grant = await _support(client)
    sup = {"Authorization": f"Bearer {grant['access_token']}"}
    assert (await client.get("/api/menu/items", headers=sup)).status_code == 200
