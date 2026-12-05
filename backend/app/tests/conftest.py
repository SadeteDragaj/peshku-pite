"""Shared pytest fixtures – in-memory SQLite async DB + HTTPX test client."""

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.deps import get_db
from app.db.base import Base
from app.main import app

# --- Async in-memory SQLite for tests (no Postgres required) ----------------
TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"

engine_test = create_async_engine(TEST_DATABASE_URL, echo=False)
async_session_test = async_sessionmaker(engine_test, class_=AsyncSession, expire_on_commit=False)


async def _override_get_db():
    async with async_session_test() as session:
        yield session


app.dependency_overrides[get_db] = _override_get_db


@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    """Create all tables before each test and drop them after."""
    async with engine_test.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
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
    """Yield a raw async session for direct DB manipulation in tests."""
    async with async_session_test() as session:
        yield session


async def staff_header(client: AsyncClient, db: AsyncSession, email: str, role: str) -> dict:
    """Create a staff account directly (self-registration only makes customers) and log in."""
    from app.core.security import hash_password
    from app.models.user import User

    db.add(User(email=email, hashed_password=hash_password("StrongPass1!"), role=role))
    await db.commit()
    resp = await client.post("/api/auth/login", json={"email": email, "password": "StrongPass1!"})
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}
