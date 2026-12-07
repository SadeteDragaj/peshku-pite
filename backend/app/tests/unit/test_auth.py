"""Unit / integration tests for the auth module.

Covers:
  - No self-registration
  - Login (success, wrong password, unknown email, tenant claims, own tenant only, inactive tenant)
  - Token refresh (success, access token rejected, garbage token)
  - GET /me (success, missing token, expired token)
  - Role-based access control via RoleChecker
  - Password hashing round-trip (argon2)
  - JWT access / refresh token structure
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import update

from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.core.tenant import TenantContext, system_scope
from app.core.tenant_resolver import cache
from app.models.tenant import Tenant
from app.models.user import User
from app.tests.conftest import TENANT_A, make_tenant

TENANT_B = TenantContext(tenant_id="rest-b", slug="restaurant-b")

# ======================================================================
# Helpers
# ======================================================================
LOGIN_URL = "/api/auth/login"
REFRESH_URL = "/api/auth/refresh"
ME_URL = "/api/auth/me"

_TEST_EMAIL = "alice@example.com"
_TEST_PASSWORD = "Str0ng!Pass"


async def _staff(db, email: str = _TEST_EMAIL, role: str = "waiter") -> None:
    """A staff member of tenant A (the test session is bound to it)."""
    db.add(User(email=email, hashed_password=hash_password(_TEST_PASSWORD), role=role, full_name="Alice"))
    await db.commit()


async def _login(client: AsyncClient, email: str = _TEST_EMAIL, password: str = _TEST_PASSWORD, **extra):
    return await client.post(LOGIN_URL, json={"email": email, "password": password, **extra})


# ======================================================================
# Password hashing (argon2)
# ======================================================================
class TestPasswordHashing:
    def test_hash_and_verify(self):
        hashed = hash_password("my-secret")
        assert verify_password("my-secret", hashed) is True

    def test_wrong_password_fails(self):
        hashed = hash_password("correct")
        assert verify_password("wrong", hashed) is False

    def test_hash_is_argon2(self):
        hashed = hash_password("test")
        assert hashed.startswith("$argon2")


# ======================================================================
# JWT tokens
# ======================================================================
class TestJWT:
    def test_access_token_has_correct_type(self):
        token = create_access_token({"sub": "u1", "role": "owner"})
        payload = decode_token(token)
        assert payload is not None
        assert payload["type"] == "access"
        assert payload["sub"] == "u1"

    def test_refresh_token_has_correct_type(self):
        token = create_refresh_token({"sub": "u1", "role": "owner"})
        payload = decode_token(token)
        assert payload is not None
        assert payload["type"] == "refresh"

    def test_garbage_token_returns_none(self):
        assert decode_token("not.a.jwt") is None


# ======================================================================
# No self-registration
# ======================================================================
@pytest.mark.asyncio
async def test_register_endpoint_is_gone(client: AsyncClient):
    resp = await client.post(
        "/api/auth/register", json={"email": "x@example.com", "password": "Str0ng!Pass", "role": "owner"}
    )
    assert resp.status_code in (404, 405)


# ======================================================================
# POST /login
# ======================================================================
class TestLogin:
    @pytest.mark.asyncio
    async def test_login_success_carries_restaurant(self, client: AsyncClient, db_session):
        await _staff(db_session)
        resp = await _login(client)
        assert resp.status_code == 200
        data = resp.json()
        assert data["restaurant_slug"] == TENANT_A.slug and data["role"] == "waiter"
        claims = decode_token(data["access_token"])
        assert claims["tid"] == TENANT_A.tenant_id and claims["ts"] == TENANT_A.slug and claims["role"] == "waiter"

    @pytest.mark.asyncio
    async def test_login_wrong_password(self, client: AsyncClient, db_session):
        await _staff(db_session)
        resp = await _login(client, password="Wr0ng!Pass")
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_login_unknown_email(self, client: AsyncClient):
        resp = await _login(client, email="nobody@example.com", password="whatever1")
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_login_without_a_tenant_rejected(self, client: AsyncClient):
        """A user row with no tenant (and not a super-admin) can't sign in anywhere."""
        with system_scope():
            from app.tests.conftest import async_session_test

            async with async_session_test() as db:
                db.add(User(email=_TEST_EMAIL, hashed_password=hash_password(_TEST_PASSWORD), role="waiter"))
                await db.commit()
        assert (await _login(client)).status_code == 401

    @pytest.mark.asyncio
    async def test_login_only_into_own_restaurant(self, client: AsyncClient, db_session):
        """Staff belong to one tenant: naming another one (or signing in on its page) fails."""
        await make_tenant(db_session, TENANT_B)
        await _staff(db_session)
        assert (await _login(client, restaurant=TENANT_A.slug)).status_code == 200
        assert (await _login(client, restaurant=TENANT_B.slug)).status_code == 401
        on_b = await client.post(
            LOGIN_URL, json={"email": _TEST_EMAIL, "password": _TEST_PASSWORD}, headers={"X-Tenant": TENANT_B.slug}
        )
        assert on_b.status_code == 401

    @pytest.mark.asyncio
    async def test_login_into_inactive_tenant_refused(self, client: AsyncClient, db_session):
        await _staff(db_session)
        with system_scope():
            (await db_session.get(Tenant, TENANT_A.tenant_id)).is_active = False
            await db_session.commit()
        cache.invalidate()
        resp = await _login(client)
        assert resp.status_code == 403 and resp.json()["detail"] == "tenant_inactive"


# ======================================================================
# POST /refresh
# ======================================================================
class TestRefresh:
    @pytest.mark.asyncio
    async def test_refresh_success(self, client: AsyncClient, db_session):
        await _staff(db_session)
        refresh_token = (await _login(client)).json()["refresh_token"]
        resp = await client.post(REFRESH_URL, json={"refresh_token": refresh_token})
        assert resp.status_code == 200
        assert decode_token(resp.json()["access_token"])["ts"] == TENANT_A.slug

    @pytest.mark.asyncio
    async def test_refresh_rechecks_the_user(self, client: AsyncClient, db_session):
        await _staff(db_session)
        refresh_token = (await _login(client)).json()["refresh_token"]
        await db_session.execute(update(User).values(active=False))
        await db_session.commit()
        resp = await client.post(REFRESH_URL, json={"refresh_token": refresh_token})
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_pre_tenancy_refresh_token_upgrades(self, client: AsyncClient, db_session):
        """Kitchen screens signed in before multi-tenancy refresh into their restaurant, no re-login."""
        await _staff(db_session)
        user_id = (await db_session.execute(User.__table__.select().where(User.email == _TEST_EMAIL))).first().id
        old = create_refresh_token({"sub": user_id, "role": "waiter"})
        resp = await client.post(REFRESH_URL, json={"refresh_token": old})
        assert resp.status_code == 200
        assert decode_token(resp.json()["access_token"])["tid"] == TENANT_A.tenant_id

    @pytest.mark.asyncio
    async def test_tokens_from_before_the_tenants_table_keep_working(self, client: AsyncClient, db_session):
        """Paired kitchen displays and open sessions hold rid/rs tokens: they still work."""
        await _staff(db_session)
        user_id = (await db_session.execute(User.__table__.select().where(User.email == _TEST_EMAIL))).first().id
        claims = {"sub": user_id, "role": "waiter", "rid": TENANT_A.tenant_id, "rs": TENANT_A.slug}
        me = await client.get(ME_URL, headers={"Authorization": f"Bearer {create_access_token(claims)}"})
        assert me.status_code == 200
        resp = await client.post(REFRESH_URL, json={"refresh_token": create_refresh_token(claims)})
        assert resp.status_code == 200 and decode_token(resp.json()["access_token"])["tid"] == TENANT_A.tenant_id

    @pytest.mark.asyncio
    async def test_refresh_with_access_token_rejected(self, client: AsyncClient, db_session):
        await _staff(db_session)
        access_token = (await _login(client)).json()["access_token"]
        resp = await client.post(REFRESH_URL, json={"refresh_token": access_token})
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_refresh_garbage_token(self, client: AsyncClient):
        resp = await client.post(REFRESH_URL, json={"refresh_token": "garbage"})
        assert resp.status_code == 401


# ======================================================================
# GET /me
# ======================================================================
class TestMe:
    @pytest.mark.asyncio
    async def test_me_success(self, client: AsyncClient, db_session):
        await _staff(db_session)
        token = (await _login(client)).json()["access_token"]
        resp = await client.get(ME_URL, headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 200
        data = resp.json()
        assert data["email"] == _TEST_EMAIL
        assert data["role"] == "waiter"
        assert data["restaurant"]["slug"] == TENANT_A.slug
        assert "id" in data and "created_at" in data

    @pytest.mark.asyncio
    async def test_me_no_token(self, client: AsyncClient):
        resp = await client.get(ME_URL)
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_me_invalid_token(self, client: AsyncClient):
        resp = await client.get(ME_URL, headers={"Authorization": "Bearer invalid.jwt.here"})
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_me_refresh_token_rejected(self, client: AsyncClient, db_session):
        """The /me endpoint must reject refresh tokens."""
        await _staff(db_session)
        refresh = (await _login(client)).json()["refresh_token"]
        resp = await client.get(ME_URL, headers={"Authorization": f"Bearer {refresh}"})
        assert resp.status_code == 401

    @pytest.mark.asyncio
    async def test_pre_tenancy_access_token_rejected(self, client: AsyncClient, db_session):
        """Access tokens without a restaurant are refused (the client then refreshes)."""
        await _staff(db_session)
        user_id = (await db_session.execute(User.__table__.select().where(User.email == _TEST_EMAIL))).first().id
        old = create_access_token({"sub": user_id, "role": "waiter"})
        assert (await client.get(ME_URL, headers={"Authorization": f"Bearer {old}"})).status_code == 401

    @pytest.mark.asyncio
    async def test_tenant_header_must_match_token(self, client: AsyncClient, db_session):
        await make_tenant(db_session, TENANT_B)
        await _staff(db_session)
        token = (await _login(client)).json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        ok = await client.get(ME_URL, headers={**headers, "X-Tenant": TENANT_A.slug})
        bad = await client.get(ME_URL, headers={**headers, "X-Tenant": TENANT_B.slug})
        unknown = await client.get(ME_URL, headers={**headers, "X-Tenant": "no-such-place"})
        assert ok.status_code == 200 and bad.status_code == 403 and unknown.status_code == 404
