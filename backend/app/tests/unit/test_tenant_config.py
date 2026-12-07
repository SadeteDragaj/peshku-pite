"""The configuration-based tenant: GET /api/tenant/config, resolution (slug, header, subdomain),
the 5-minute cache, and the add-tenant CLI."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app import cli
from app.core.config import settings
from app.core.security import verify_password
from app.core.tenant import TenantContext, system_scope
from app.core.tenant_config import Features, config, read_settings, write_settings
from app.core.tenant_resolver import TenantCache, cache
from app.models.tenant import Tenant
from app.models.user import User
from app.tests.conftest import TENANT_A, async_session_test, auth_for, make_tenant

SLUG = TENANT_A.slug
TENANT_B = TenantContext(tenant_id="rest-b", slug="restaurant-b")


async def _edit(tenant_id: str, **values) -> None:
    async with async_session_test() as db:
        with system_scope():
            tenant = await db.get(Tenant, tenant_id)
            for k, v in values.items():
                setattr(tenant, k, v)
            await db.commit()
    cache.invalidate()


# --------------------------------------------------------------------------- the endpoint
@pytest.mark.asyncio
async def test_config_has_branding_features_and_settings_and_nothing_secret(client: AsyncClient):
    await _edit(
        TENANT_A.tenant_id,
        logo_url="/media/rest-a/brand/logo.png",
        primary_color="#183A3D",
        features={"ratings": False},
        settings={"kitchen_warn_min": 6, "private": {"printer_token": "TOP-SECRET"}},
    )
    resp = await client.get("/api/tenant/config", params={"slug": SLUG})
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Restaurant A" and body["slug"] == SLUG
    assert body["logo_url"] == body["favicon_url"] == "/media/rest-a/brand/logo.png"  # favicon falls back
    assert body["primary_color"] == "#183A3D" and body["font_stack"]
    assert body["features"]["ratings"] is False and body["features"]["call_waiter"] is True
    assert body["settings"]["kitchen_warn_min"] == 6
    assert "TOP-SECRET" not in resp.text and "private" not in body["settings"]
    for secret in ("id", "subdomain", "is_active", "event_seq", "device_key", "hashed_password"):
        assert secret not in body


@pytest.mark.asyncio
async def test_config_by_header_and_unknown_or_missing_tenant(client: AsyncClient):
    assert (await client.get("/api/tenant/config", headers={"X-Tenant": SLUG})).json()["slug"] == SLUG
    resp = await client.get("/api/tenant/config", params={"slug": "no-such-place"})
    assert resp.status_code == 404 and resp.json()["detail"] == "tenant_not_found"
    assert (await client.get("/api/tenant/config")).status_code == 404


@pytest.mark.asyncio
async def test_inactive_tenant_has_no_config(client: AsyncClient):
    await _edit(TENANT_A.tenant_id, is_active=False)
    resp = await client.get("/api/tenant/config", params={"slug": SLUG})
    assert resp.status_code == 403 and resp.json()["detail"] == "tenant_inactive"


@pytest.mark.asyncio
async def test_unreadable_json_falls_back_to_defaults(client: AsyncClient):
    await _edit(TENANT_A.tenant_id, features={"ratings": "maybe"}, settings={"kitchen_warn_min": "soon"})
    body = (await client.get("/api/tenant/config", params={"slug": SLUG})).json()
    assert body["features"] == Features().model_dump()
    assert body["settings"]["kitchen_warn_min"] == 8


# --------------------------------------------------------------------------- subdomains
@pytest.mark.asyncio
async def test_subdomain_names_the_tenant(client: AsyncClient, db_session, monkeypatch):
    monkeypatch.setattr(settings, "APP_DOMAIN", "tablio.app")
    await make_tenant(db_session, TENANT_B, "Restaurant B")
    await _edit(TENANT_B.tenant_id, subdomain="bistro-b")
    await _edit(TENANT_A.tenant_id, subdomain="menu.restaurant-a.al")  # a tenant's own host name

    async def name(host: str, **headers) -> tuple[int, str]:
        resp = await client.get("/api/tenant/config", headers={"Host": host, **headers})
        return resp.status_code, resp.json().get("slug") or resp.json()["detail"]

    assert await name("bistro-b.tablio.app") == (200, TENANT_B.slug)
    assert await name("menu.restaurant-a.al") == (200, SLUG)
    # The page's slug must agree with the host
    assert await name("bistro-b.tablio.app", **{"X-Tenant": SLUG}) == (403, "tenant_mismatch")
    # A staff token for A is refused on B's host
    resp = await client.get("/api/orders/", headers={"Host": "bistro-b.tablio.app", **auth_for("u", "owner")})
    assert resp.status_code in (401, 403)


# --------------------------------------------------------------------------- cache
@pytest.mark.asyncio
async def test_cache_keeps_lookups_for_the_ttl_and_forgets_on_invalidate(monkeypatch):
    local = TenantCache(ttl=300)
    local.session_factory = async_session_test
    clock = [1000.0]
    monkeypatch.setattr("app.core.tenant_resolver.time.monotonic", lambda: clock[0])
    assert (await local.by_slug(SLUG)).name == "Restaurant A"
    await _edit(TENANT_A.tenant_id, name="Renamed")
    clock[0] += 299
    assert (await local.by_slug(SLUG)).name == "Restaurant A"  # still cached
    clock[0] += 2
    assert (await local.by_slug(SLUG)).name == "Renamed"  # 5 minutes later: re-read
    await _edit(TENANT_A.tenant_id, name="Again")
    local.invalidate(await local.by_slug(SLUG))
    assert (await local.by_slug(SLUG)).name == "Again"
    # "No such tenant" is remembered only briefly, so a newly added tenant shows up soon
    assert await local.by_slug("later") is None
    async with async_session_test() as db:
        await make_tenant(db, TenantContext(tenant_id="t-later", slug="later"))
    clock[0] += 31
    assert (await local.by_slug("later")).id == "t-later"


# --------------------------------------------------------------------------- typed helper
def test_typed_helper_reads_and_writes():
    tenant = Tenant(features={"inventory": True, "unknown": True}, settings={})
    cfg = config(tenant)
    assert cfg.features.inventory is True and cfg.features.ratings is True
    write_settings(tenant, kitchen_warn_min=5)
    assert read_settings(tenant.settings).kitchen_warn_min == 5
    with pytest.raises(ValueError):
        write_settings(tenant, kitchen_warn_min=99, kitchen_late_min=10)  # warn must come before late


# --------------------------------------------------------------------------- CLI
@pytest.fixture
def cli_db(monkeypatch, tmp_path):
    monkeypatch.setattr(cli, "async_session", async_session_test)
    monkeypatch.setattr(settings, "MEDIA_ROOT", str(tmp_path))
    return tmp_path


@pytest.mark.asyncio
async def test_add_tenant_creates_the_row_the_owner_and_the_uploads_folder(client: AsyncClient, cli_db, capsys):
    args = cli.build_parser().parse_args(
        ["add-tenant", "--slug", "kafe-terra", "--name", "Kafe Terra", "--owner-email", "Arta@KafeTerra.al",
         "--primary", "#7a3e2b", "--feature", "inventory=on", "--feature", "ratings=off"]
    )  # fmt: skip
    await cli.add_tenant(args)
    out = capsys.readouterr().out
    password = out.split("Temporary password:")[1].split()[0]
    async with async_session_test() as db:
        with system_scope():
            tenant = (await db.execute(select(Tenant).where(Tenant.slug == "kafe-terra"))).scalar_one()
            owner = (await db.execute(select(User).where(User.email == "arta@kafeterra.al"))).scalar_one()
    assert tenant.is_active and tenant.primary_color == "#7A3E2B"
    assert tenant.features["inventory"] is True and tenant.features["ratings"] is False
    assert owner.tenant_id == tenant.id and owner.role == "owner" and verify_password(password, owner.hashed_password)
    assert (cli_db / tenant.id).is_dir()
    # The owner signs in to their own tenant straight away
    login = await client.post("/api/auth/login", json={"email": "arta@kafeterra.al", "password": password})
    assert login.status_code == 200 and login.json()["restaurant_slug"] == "kafe-terra"
    assert (await client.get("/api/tenant/config", params={"slug": "kafe-terra"})).json()["name"] == "Kafe Terra"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "extra,message",
    [
        (["--slug", SLUG], "already exists"),
        (["--slug", "api"], "reserved"),
        (["--slug", "Bad Slug!"], "--slug"),
        (["--slug", "fine-slug", "--primary", "red"], "#1A2B3C"),
        (["--slug", "fine-slug", "--accent", "#7A7A7A"], "--accent"),
        (["--slug", "fine-slug", "--feature", "jetpack=on"], "--feature"),
    ],
)
async def test_add_tenant_refuses_bad_input(cli_db, extra, message):
    base = ["add-tenant", "--name", "X", "--owner-email", "x@x.al"]
    with pytest.raises(cli.CliError, match=message):
        await cli.add_tenant(cli.build_parser().parse_args(base + extra))
    async with async_session_test() as db:
        with system_scope():
            assert (await db.execute(select(User).where(User.email == "x@x.al"))).first() is None


@pytest.mark.asyncio
async def test_add_tenant_refuses_an_email_that_already_has_an_account(cli_db, db_session):
    db_session.add(User(id="u-1", email="taken@x.al", hashed_password="h"))
    await db_session.commit()
    args = ["add-tenant", "--slug", "new-place", "--name", "N", "--owner-email", "taken@x.al"]
    with pytest.raises(cli.CliError, match="already has an account"):
        await cli.add_tenant(cli.build_parser().parse_args(args))


def test_copy_assets_never_overwrites(cli_db, tmp_path, monkeypatch):
    assets = tmp_path / "assets"
    (assets / "kafe" / "brand").mkdir(parents=True)
    (assets / "kafe" / "brand" / "logo.png").write_bytes(b"new")
    monkeypatch.setattr(cli, "ASSETS", assets)
    assert cli.copy_assets("kafe", "t-1") == 1
    target = cli_db / "t-1" / "brand" / "logo.png"
    target.write_bytes(b"replaced by the owner")
    assert cli.copy_assets("kafe", "t-1") == 0 and target.read_bytes() == b"replaced by the owner"
