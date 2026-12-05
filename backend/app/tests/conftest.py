"""Shared pytest fixtures – in-memory SQLite async DB + HTTPX test client.

Every test gets a default restaurant ``TENANT_A`` (slug = settings.LEGACY_TENANT_SLUG, so the
pre-tenancy ``/api/guest/…`` routes resolve to it) with one branch. ``db_session`` is bound to
it, and staff ``User`` rows a test adds get a Membership there automatically (role = the
user's ``role`` field) – so tests written before multi-tenancy run unchanged as tenant A.
Isolation tests create a second restaurant with ``make_tenant``.
"""

import os

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.core.deps import get_db
from app.core.security import create_access_token, hash_password
from app.core.tenant import TenantContext, system_scope
from app.db.base import Base
from app.main import app
from app.models.tenant import Branch, Membership, Restaurant
from app.models.user import User

# --- In-memory SQLite by default; set TEST_DATABASE_URL to run on Postgres --------
# (that database is wiped by every test)
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "sqlite+aiosqlite:///:memory:")

engine_test = create_async_engine(
    TEST_DATABASE_URL, echo=False, poolclass=NullPool if TEST_DATABASE_URL.startswith("postgresql") else None
)

if TEST_DATABASE_URL.startswith("sqlite"):

    @event.listens_for(engine_test.sync_engine, "connect")
    def _sqlite_foreign_keys(dbapi_connection, _record):
        # Enforce FKs (incl. the composite same-restaurant ones) like Postgres does
        dbapi_connection.execute("PRAGMA foreign_keys=ON")


async_session_test = async_sessionmaker(engine_test, class_=AsyncSession, expire_on_commit=False)

TENANT_A = TenantContext(
    restaurant_id="rest-a", slug=settings.LEGACY_TENANT_SLUG, timezone="Europe/Tirane", default_branch_id="branch-a"
)


async def _override_get_db():
    async with async_session_test() as session:
        yield session


app.dependency_overrides[get_db] = _override_get_db


@event.listens_for(Session, "before_flush")
def _auto_membership(session: Session, flush_context, instances) -> None:
    """Test convenience: a User added through a tenant-bound test session joins that tenant."""
    ctx: TenantContext | None = session.info.get("tenant")
    if ctx is None:
        return
    for obj in list(session.new):
        if isinstance(obj, User) and not session.info.get("no_auto_membership"):
            if obj.id is None:
                import uuid

                obj.id = str(uuid.uuid4())
            session.add(Membership(user_id=obj.id, role=obj.role, restaurant_id=ctx.restaurant_id))


async def make_tenant(db: AsyncSession, ctx: TenantContext, name: str = "") -> None:
    with system_scope():
        db.add(Restaurant(id=ctx.restaurant_id, name=name or ctx.slug, slug=ctx.slug, status="active"))
        await db.flush()
        db.add(Branch(id=ctx.default_branch_id, restaurant_id=ctx.restaurant_id, name="Main", slug="main"))
        await db.commit()


def token_for(user_id: str, role: str, ctx: TenantContext = TENANT_A) -> str:
    return create_access_token({"sub": user_id, "role": role, "rid": ctx.restaurant_id, "rs": ctx.slug})


def auth_for(user_id: str, role: str, ctx: TenantContext = TENANT_A) -> dict:
    return {"Authorization": f"Bearer {token_for(user_id, role, ctx)}"}


@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    """Create all tables and tenant A before each test, drop them after."""
    from app.api.ws import manager

    manager.reset()  # fresh groups and publisher; the log restarts with the database
    manager.session_factory = async_session_test
    async with engine_test.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with async_session_test() as db:
        await make_tenant(db, TENANT_A, "Restaurant A")
    yield
    async with engine_test.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture
async def client():
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as ac:
        yield ac


@pytest_asyncio.fixture
async def db_session() -> AsyncSession:
    """A raw async session bound to tenant A, for direct DB manipulation in tests."""
    async with async_session_test() as session:
        session.info["tenant"] = TENANT_A
        yield session


async def staff_header(client: AsyncClient, db: AsyncSession, email: str, role: str) -> dict:
    """Create a staff account in tenant A directly and log in."""
    db.add(User(email=email, hashed_password=hash_password("StrongPass1!"), role=role))
    await db.commit()
    resp = await client.post("/api/auth/login", json={"email": email, "password": "StrongPass1!"})
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}
