"""Tablio console: add a restaurant with its first owner, change its look, upload its logo – and
each restaurant stays its own: own look, own staff, own menu."""

import io

import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.core.tenant import system_scope
from app.models.tenant import AuditLog, Tenant
from app.models.user import User
from app.tests.conftest import TENANT_A, async_session_test, auth_for

PW = "StrongPass1!"
NEW = {"slug": "salt-demo", "name": "Salt Prishtina", "owner_email": "Owner@Salt.al", "owner_name": "Drita",
       "primary_color": "#1f2a24", "accent_color": "#1F5C3F", "font_family": "lora"}  # fmt: skip


@pytest.fixture
def media_root(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "MEDIA_ROOT", str(tmp_path))
    return tmp_path


async def _sa(client: AsyncClient) -> dict:
    async with async_session_test() as db:
        with system_scope():
            db.add(User(id="u-sa", email="ops@tablio.app", hashed_password=hash_password(PW), is_superadmin=True))
            await db.commit()
    login = (await client.post("/api/auth/login", json={"email": "ops@tablio.app", "password": PW})).json()
    return {"Authorization": f"Bearer {login['access_token']}"}


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (120, 120), (31, 92, 63)).save(out, "PNG")
    return out.getvalue()


@pytest.mark.asyncio
async def test_adds_a_restaurant_whose_owner_signs_in_to_it(client: AsyncClient, media_root):
    sa = await _sa(client)
    res = await client.post("/api/platform/tenants", headers=sa, json=NEW)
    assert res.status_code == 201, res.text
    made = res.json()
    t = made["tenant"]
    assert (t["slug"], t["name"], t["primary_color"], t["font_family"]) == (
        "salt-demo",
        "Salt Prishtina",
        "#1F2A24",
        "lora",
    )
    assert t["owners"] == [{"email": "owner@salt.al", "full_name": "Drita"}] and t["staff"] == 1
    assert t["features"]["call_waiter"] is True and (media_root / t["id"]).is_dir()
    # The owner signs in to their own restaurant – and only theirs
    login = await client.post(
        "/api/auth/login", json={"email": "owner@salt.al", "password": made["temporary_password"]}
    )
    assert login.status_code == 200 and login.json()["restaurant_slug"] == "salt-demo"
    config = (await client.get("/api/tenant/config", params={"slug": "salt-demo"})).json()
    assert (config["name"], config["accent_color"]) == ("Salt Prishtina", "#1F5C3F")
    # A new restaurant starts empty: no menu, tables or orders of anyone else
    assert (await client.get("/api/guest/salt-demo/menu")).json() == []
    async with async_session_test() as db:
        with system_scope():
            assert (await db.execute(select(AuditLog).where(AuditLog.action == "tenant_created"))).scalar_one()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change,field",
    [
        ({"slug": "api"}, "slug"),
        ({"slug": "Bad Slug"}, "slug"),
        ({"slug": TENANT_A.slug}, "slug"),
        ({"primary_color": "green"}, "primary_color"),
        ({"accent_color": "#7A7A7A"}, "accent_color"),
        ({"font_family": "comic-sans"}, "font_family"),
        ({"owner_email": "not-an-email"}, "owner_email"),
        ({"features": {"jetpack": True}}, "features"),
        ({"time_zone": "Mars/Base"}, "time_zone"),
    ],
)
async def test_refuses_a_restaurant_it_cant_make_and_writes_nothing(client: AsyncClient, media_root, change, field):
    sa = await _sa(client)
    res = await client.post("/api/platform/tenants", headers=sa, json={**NEW, **change})
    assert res.status_code == 422 and res.json()["detail"].startswith(f"{field}:")
    async with async_session_test() as db:
        with system_scope():
            assert (await db.execute(select(User).where(User.email == "owner@salt.al"))).first() is None


@pytest.mark.asyncio
async def test_changes_the_look_and_uploads_the_logo_into_that_restaurant_only(client: AsyncClient, media_root):
    sa = await _sa(client)
    tid = (await client.post("/api/platform/tenants", headers=sa, json=NEW)).json()["tenant"]["id"]
    res = await client.patch(
        f"/api/platform/tenants/{tid}",
        headers=sa,
        json={"name": "Salt", "accent_color": "#c8f135", "features": {"inventory": True}},
    )
    assert res.status_code == 200 and res.json()["name"] == "Salt" and res.json()["accent_color"] == "#C8F135"
    assert res.json()["features"]["inventory"] is True
    assert (await client.get("/api/tenant/config", params={"slug": "salt-demo"})).json()["name"] == "Salt"
    assert (
        await client.patch(f"/api/platform/tenants/{tid}", headers=sa, json={"accent_color": "#7A7A7A"})
    ).status_code == 422

    up = await client.post(
        f"/api/platform/tenants/{tid}/images/logo", headers=sa, files={"file": ("l.png", _png(), "image/png")}
    )
    assert up.status_code == 200, up.text
    logo = up.json()["logo_url"]
    assert logo.startswith(f"/media/{tid}/logo/") and (media_root / logo.removeprefix("/media/")).is_file()
    assert (await client.get("/api/tenant/config", params={"slug": "salt-demo"})).json()["logo_url"] == logo
    bad = await client.post(
        f"/api/platform/tenants/{tid}/images/logo", headers=sa, files={"file": ("x.png", b"nope", "image/png")}
    )
    assert bad.status_code == 422
    # Peshku (tenant A) kept its own look
    async with async_session_test() as db:
        with system_scope():
            a = await db.get(Tenant, TENANT_A.tenant_id)
            assert a.name != "Salt" and a.logo_url != logo


@pytest.mark.asyncio
async def test_sets_the_guest_style_and_keeps_the_rest(client: AsyncClient, media_root):
    sa = await _sa(client)
    tid = (await client.post("/api/platform/tenants", headers=sa, json=NEW)).json()["tenant"]["id"]
    url = f"/api/platform/tenants/{tid}"
    style = {"background": "#e7e4db", "text": "#171b19", "corners": "square", "shadows": False,
             "body_font": "instrument-sans", "label_font": "dm-mono", "heading_weight": "light"}  # fmt: skip
    res = await client.patch(url, headers=sa, json={"style": style, "font_family": "newsreader"})
    assert res.status_code == 200, res.text
    assert res.json()["style"] == {**style, "background": "#E7E4DB", "text": "#171B19"}
    public = (await client.get("/api/tenant/config", params={"slug": "salt-demo"})).json()
    assert public["settings"]["style"]["corners"] == "square" and public["font_family"] == "newsreader"
    assert public["settings"]["style"] == res.json()["style"]

    # Only the given keys change; the rest of the style and the other settings stay
    res = await client.patch(url, headers=sa, json={"style": {"corners": "soft"}})
    assert res.json()["style"] == {**style, "background": "#E7E4DB", "text": "#171B19", "corners": "soft"}
    async with async_session_test() as db:
        with system_scope():
            t = await db.get(Tenant, tid)
            assert t.settings["stations"] and t.settings["kitchen_late_min"] == 15
            logged = (await db.execute(select(AuditLog).where(AuditLog.action == "tenant_updated"))).scalars().all()
            assert [sorted(a.data["fields"]) for a in logged] == [["font_family", "style"], ["style"]]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "style",
    [
        {"background": "#E7E4DB", "text": "#D8D4CA"},  # text doesn't read on the background
        {"background": "#E7E4DB"},  # only one of the two colours
        {"background": "beige", "text": "#000000"},
        {"corners": "wavy"},
        {"body_font": "comic-sans"},
        {"label_font": "papyrus"},
        {"heading_weight": "heavy"},
        {"sparkles": True},
    ],
)
async def test_refuses_a_style_that_wont_work_and_changes_nothing(client: AsyncClient, media_root, style):
    sa = await _sa(client)
    tid = (await client.post("/api/platform/tenants", headers=sa, json=NEW)).json()["tenant"]["id"]
    res = await client.patch(f"/api/platform/tenants/{tid}", headers=sa, json={"style": style, "name": "Changed"})
    assert res.status_code == 422 and res.json()["detail"].startswith("style: ")
    detail = (await client.get(f"/api/platform/tenants/{tid}", headers=sa)).json()
    assert detail["name"] == "Salt Prishtina" and detail["style"]["corners"] == "rounded"


@pytest.mark.asyncio
async def test_only_platform_admins_use_the_console(client: AsyncClient, media_root):
    owner = auth_for("u-owner", "owner")
    assert (await client.post("/api/platform/tenants", headers=owner, json=NEW)).status_code == 403
    assert (
        await client.patch(f"/api/platform/tenants/{TENANT_A.tenant_id}", headers=owner, json={"name": "x"})
    ).status_code == 403
    assert (await client.get("/api/platform/options", headers=owner)).status_code == 403
    sa = await _sa(client)
    opts = (await client.get("/api/platform/options", headers=sa)).json()
    assert "lora" in opts["fonts"] and "inventory" in opts["features"]
    assert (await client.get("/api/platform/tenants/nope", headers=sa)).status_code == 404


@pytest.mark.asyncio
async def test_venue_is_chosen_once_when_the_tenant_is_added(client: AsyncClient, media_root):
    sa = await _sa(client)
    assert (await client.post("/api/platform/tenants", headers=sa, json={**NEW, "venue": "spa"})).status_code == 422
    made = (await client.post("/api/platform/tenants", headers=sa, json={**NEW, "venue": "hotel"})).json()["tenant"]
    assert made["venue"] == "hotel"
    await client.patch(f"/api/platform/tenants/{made['id']}", headers=sa, json={"venue": "restaurant", "name": "Hotel"})
    after = (await client.get(f"/api/platform/tenants/{made['id']}", headers=sa)).json()
    assert after["name"] == "Hotel" and after["venue"] == "hotel"
    other = {**NEW, "slug": "plain", "owner_email": "p@x.al"}
    made = (await client.post("/api/platform/tenants", headers=sa, json=other)).json()["tenant"]
    assert made["venue"] == "restaurant"
