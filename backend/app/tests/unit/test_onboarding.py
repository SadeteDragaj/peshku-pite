"""Phase 7 – self sign-up and the owner's set-up wizard (account → restaurant + slug → branding →
menu → tables → QR → go live)."""

from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.api import onboarding
from app.core.config import settings
from app.core.security import hash_password
from app.core.tenant import system_scope
from app.models.tenant import AuditLog, Branch, Membership, Restaurant
from app.models.user import User
from app.services import mailer
from app.tests.conftest import async_session_test

PW = "StrongPass1!"
SIGNUP = {
    "full_name": "Arta Hoxha",
    "email": "arta@furra.al",
    "password": PW,
    "restaurant_name": "Furra e Lagjes",
    "slug": "furra-e-lagjes",
    "address": "Rruga e Durrësit 12, Tiranë",
    "currency": "EUR",
    "default_language": "sq",
}


@pytest.fixture(autouse=True)
def fresh_limits():
    onboarding._recent.clear()
    mailer.outbox.clear()


async def _signup(client: AsyncClient, **overrides) -> dict:
    res = await client.post("/api/onboarding/signup", json={**SIGNUP, **overrides})
    assert res.status_code == 201, res.text
    body = res.json()
    return {"Authorization": f"Bearer {body['access_token']}", "X-Restaurant": body["restaurant_slug"]}


def _utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


# --------------------------------------------------------------------------- slug
@pytest.mark.asyncio
async def test_slug_is_made_from_the_name_and_checked(client: AsyncClient):
    res = (await client.get("/api/onboarding/slug", params={"name": "Furra e Lagjes – Tiranë"})).json()
    assert res == {"slug": "furra-e-lagjes-tirane", "available": True, "reason": "", "suggestion": ""}
    taken = (await client.get("/api/onboarding/slug", params={"slug": settings.LEGACY_TENANT_SLUG})).json()
    assert (taken["available"], taken["reason"], taken["suggestion"]) == (
        False,
        "taken",
        f"{settings.LEGACY_TENANT_SLUG}-2",
    )
    reserved = (await client.get("/api/onboarding/slug", params={"slug": "admin"})).json()
    assert reserved["reason"] == "reserved" and reserved["suggestion"] == "admin-2"
    for bad in ("a", "Has Space", "-dash", "dash-", "two--dashes", "ëë"):
        assert (await client.get("/api/onboarding/slug", params={"slug": bad})).json()["available"] is False


# --------------------------------------------------------------------------- sign-up
@pytest.mark.asyncio
async def test_signup_creates_restaurant_branch_owner_and_signs_in(client: AsyncClient):
    hdr = await _signup(client)
    me = (await client.get("/api/auth/me", headers=hdr)).json()
    assert me["role"] == "owner" and me["email"] == "arta@furra.al"
    assert me["restaurant"]["slug"] == "furra-e-lagjes"
    assert (me["restaurant"]["status"], me["restaurant"]["live"]) == ("trial", False)
    async with async_session_test() as db:
        with system_scope():
            r = (await db.execute(select(Restaurant).where(Restaurant.slug == "furra-e-lagjes"))).scalar_one()
            assert r.plan == "starter" and r.live_at is None and r.branding["address"].startswith("Rruga")
            days = (_utc(r.trial_ends_at) - datetime.now(timezone.utc)).days
            assert settings.TRIAL_DAYS - 1 <= days <= settings.TRIAL_DAYS
            assert (await db.execute(select(Branch).where(Branch.restaurant_id == r.id))).scalar_one().slug == "main"
            member = (await db.execute(select(Membership).where(Membership.restaurant_id == r.id))).scalar_one()
            assert member.role == "owner"
            audit = (await db.execute(select(AuditLog.action).where(AuditLog.restaurant_id == r.id))).scalars().all()
            assert "billing_signup" in audit
    assert mailer.outbox[-1].to == ["arta@furra.al"] and "Furra e Lagjes" in mailer.outbox[-1].subject


@pytest.mark.asyncio
async def test_signup_refuses_taken_and_reserved_slugs_with_a_suggestion(client: AsyncClient):
    res = await client.post("/api/onboarding/signup", json={**SIGNUP, "slug": settings.LEGACY_TENANT_SLUG})
    assert res.status_code == 409
    assert res.json()["detail"] == {"code": "slug_taken", "suggestion": f"{settings.LEGACY_TENANT_SLUG}-2"}
    res = await client.post("/api/onboarding/signup", json={**SIGNUP, "slug": "kitchen"})
    assert res.status_code == 409 and res.json()["detail"]["code"] == "slug_reserved"
    res = await client.post("/api/onboarding/signup", json={**SIGNUP, "password": "short"})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_an_existing_account_needs_its_password_to_add_a_restaurant(client: AsyncClient, db_session):
    db_session.add(User(id="u-arta", email="arta@furra.al", hashed_password=hash_password(PW), role="waiter"))
    await db_session.commit()  # a waiter at restaurant A
    res = await client.post("/api/onboarding/signup", json={**SIGNUP, "password": "WrongPass9!"})
    assert res.status_code == 409 and res.json()["detail"]["code"] == "email_registered"
    hdr = await _signup(client)
    assert (await client.get("/api/auth/me", headers=hdr)).json()["id"] == "u-arta"
    # Still a waiter at A, now the owner of the new restaurant
    login = await client.post(
        "/api/auth/login", json={"email": "arta@furra.al", "password": PW, "restaurant": "furra-e-lagjes"}
    )
    assert login.json()["role"] == "owner"
    login = await client.post(
        "/api/auth/login", json={"email": "arta@furra.al", "password": PW, "restaurant": settings.LEGACY_TENANT_SLUG}
    )
    assert login.json()["role"] == "waiter"


@pytest.mark.asyncio
async def test_signups_are_rate_limited_per_address(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(onboarding, "SIGNUPS_PER_HOUR", 1)
    await _signup(client)
    res = await client.post("/api/onboarding/signup", json={**SIGNUP, "email": "b@x.al", "slug": "furra-2"})
    assert res.status_code == 429


# --------------------------------------------------------------------------- the wizard
@pytest.mark.asyncio
async def test_wizard_from_empty_restaurant_to_live_and_first_order(client: AsyncClient):
    hdr = await _signup(client)
    slug = "furra-e-lagjes"
    status = (await client.get("/api/onboarding/status", headers=hdr)).json()
    assert (status["step"], status["live"], status["missing"]) == (3, False, ["menu", "tables"])
    nope = await client.post("/api/onboarding/go-live", headers=hdr)
    assert nope.status_code == 409 and nope.json()["detail"] == {"code": "not_ready", "missing": ["menu", "tables"]}

    # 3 branding · 4 menu · 5 tables (the regular owner endpoints)
    assert (await client.put("/api/restaurant/branding", headers=hdr, json={"accent": "#1B4D8C"})).status_code == 200
    cat = (await client.post("/api/menu/categories", headers=hdr, json={"name": "Byrek"})).json()
    item = (
        await client.post(
            "/api/menu/items", headers=hdr, json={"category_id": cat["id"], "name": "Me spinaq", "price": 1.5}
        )
    ).json()
    zone = (await client.post("/api/tables/zones", headers=hdr, json={"name": "Salla"})).json()
    tables = await client.post("/api/tables/bulk", headers=hdr, json={"count": 6, "seats": 2, "zone_id": zone["id"]})
    assert tables.status_code == 201 and [t["number"] for t in tables.json()] == [1, 2, 3, 4, 5, 6]
    # 6 QR codes printed
    status = (await client.put("/api/onboarding/step", headers=hdr, json={"step": 7, "qr_downloaded": True})).json()
    assert status["checklist"] == {
        "branding": True,
        "categories": 1,
        "items": 1,
        "zones": 1,
        "tables": 6,
        "qr_downloaded": True,
    }
    assert status["step"] == 7 and status["can_go_live"]

    # Before going live guests see the menu but can't order
    key = (await client.get("/api/tables/tablets", headers=hdr)).json()[0]["device_key"]
    guest = {"X-Table-Key": key}
    assert (await client.get(f"/api/guest/{slug}/menu")).status_code == 200
    order = {"items": [{"menu_item_id": item["id"], "quantity": 2}]}
    res = await client.post(f"/api/guest/{slug}/tables/1/orders", headers=guest, json=order)
    assert res.status_code == 409 and res.json()["detail"] == "ordering_paused"

    # 7 go live
    live = await client.post("/api/onboarding/go-live", headers=hdr)
    assert live.status_code == 200 and live.json()["live"] and live.json()["live_at"]
    assert (await client.get("/api/auth/me", headers=hdr)).json()["restaurant"]["live"] is True
    assert "live" in mailer.outbox[-1].subject
    res = await client.post(f"/api/guest/{slug}/tables/1/orders", headers=guest, json=order)
    assert res.status_code == 201 and res.json()["status"] == "pending"
    # Pressing it again changes nothing
    again = await client.post("/api/onboarding/go-live", headers=hdr)
    assert again.status_code == 200 and again.json()["live_at"][:26] == live.json()["live_at"][:26]


@pytest.mark.asyncio
async def test_only_owners_run_the_wizard(client: AsyncClient, db_session):
    from app.tests.conftest import auth_for

    db_session.add(User(id="u-m", email="m@x.al", hashed_password="x", role="manager"))
    await db_session.commit()
    mgr = auth_for("u-m", "manager")
    assert (await client.get("/api/onboarding/status", headers=mgr)).status_code == 403
    assert (await client.post("/api/onboarding/go-live", headers=mgr)).status_code == 403


@pytest.mark.asyncio
async def test_existing_restaurants_are_live_already(client: AsyncClient, db_session):
    """Restaurants not made by sign-up (Peshku i Pitë, scripts, the demo) take orders as before."""
    from app.tests.conftest import TENANT_A

    r = await db_session.get(Restaurant, TENANT_A.restaurant_id)
    assert r.live_at is not None and _utc(r.live_at) <= datetime.now(timezone.utc) + timedelta(seconds=1)


@pytest.mark.asyncio
async def test_bulk_tables_are_all_or_nothing(client: AsyncClient):
    hdr = await _signup(client)
    assert (await client.post("/api/tables/bulk", headers=hdr, json={"from_number": 3, "count": 2})).status_code == 201
    res = await client.post("/api/tables/bulk", headers=hdr, json={"from_number": 1, "count": 5})
    assert res.status_code == 409 and "3, 4" in res.json()["detail"]
    assert len((await client.get("/api/tables/", headers=hdr)).json()) == 2
