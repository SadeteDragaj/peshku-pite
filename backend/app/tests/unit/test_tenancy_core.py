"""The central isolation machinery itself: query filter, write guard, fail-closed, DB constraints."""

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError

from app.core.tenant import TenantContext, TenantContextMissing, TenantViolation, system_scope, tenant_scope
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem
from app.models.table import Table
from app.tests.conftest import TENANT_A, async_session_test, make_tenant

TENANT_B = TenantContext(tenant_id="rest-b", slug="restaurant-b")


@pytest.fixture
async def data(db_session):
    await make_tenant(db_session, TENANT_B)
    for ctx, p in ((TENANT_A, "a"), (TENANT_B, "b")):
        async with async_session_test() as db:
            db.info["tenant"] = ctx
            db.add_all([MenuCategory(id=f"{p}-cat", name="Pije"), Table(id=f"{p}-t", number=7)])
            await db.flush()
            db.add(MenuItem(id=f"{p}-item", category_id=f"{p}-cat", name="Ujë", price=1))
            await db.flush()
            o = Order(id=f"{p}-o", table_id=f"{p}-t")
            o.items.append(OrderItem(menu_item_id=f"{p}-item", unit_price=1, subtotal=1))
            db.add(o)
            await db.commit()


async def _as(ctx):
    db = async_session_test()
    db.info["tenant"] = ctx
    return db


@pytest.mark.asyncio
async def test_queries_only_see_current_restaurant(data):
    async with await _as(TENANT_A) as db:
        assert (await db.execute(select(func.count(Order.id)))).scalar() == 1
        assert (await db.execute(select(func.count()).select_from(Order))).scalar() == 1
        assert (await db.execute(select(Order.id))).scalars().all() == ["a-o"]
        assert await db.get(Order, "b-o") is None
        cats = (await db.execute(select(MenuCategory))).scalars().all()
        assert [c.id for c in cats] == ["a-cat"] and [i.id for i in cats[0].items] == ["a-item"]
        assert len((await db.execute(select(OrderItem.id).join(Order))).all()) == 1


@pytest.mark.asyncio
async def test_bulk_update_and_delete_are_filtered(data):
    async with await _as(TENANT_A) as db:
        assert (await db.execute(update(Order).values(notes="x"))).rowcount == 1
        assert (await db.execute(delete(MenuItem).where(MenuItem.id == "b-item"))).rowcount == 0
        await db.commit()
    async with async_session_test() as db:
        with system_scope():
            assert (await db.get(Order, "b-o")).notes == ""


@pytest.mark.asyncio
async def test_no_restaurant_in_context_fails_closed(data):
    async with async_session_test() as db:
        for stmt in (select(Order), select(func.count(Order.id)), select(MenuItem.name)):
            with pytest.raises(TenantContextMissing):
                await db.execute(stmt)
        db.add(MenuCategory(name="x"))
        with pytest.raises(TenantContextMissing):
            await db.flush()


@pytest.mark.asyncio
async def test_writes_to_other_restaurant_are_rejected(data):
    async with await _as(TENANT_A) as db:
        with system_scope():
            theirs = await db.get(Order, "b-o")
        theirs.notes = "hacked"
        with pytest.raises(TenantViolation):
            await db.flush()
    async with await _as(TENANT_A) as db:
        db.add(MenuCategory(name="x", tenant_id=TENANT_B.tenant_id))
        with pytest.raises(TenantViolation):
            await db.flush()
    async with await _as(TENANT_A) as db:
        mine = await db.get(MenuCategory, "a-cat")
        mine.tenant_id = TENANT_B.tenant_id  # moving a row between restaurants
        with pytest.raises(TenantViolation):
            await db.flush()


@pytest.mark.asyncio
async def test_new_rows_are_stamped_with_their_tenant(data):
    async with await _as(TENANT_A) as db:
        t = Table(number=12)
        db.add(t)
        await db.flush()
        assert t.tenant_id == TENANT_A.tenant_id


@pytest.mark.asyncio
async def test_users_belong_to_one_tenant_and_only_super_admins_to_none(data):
    from app.models.user import User

    async with await _as(TENANT_A) as db:
        db.add(User(id="u-x", email="x@a.com", hashed_password="h"))
        await db.flush()
        assert (await db.get(User, "u-x")).tenant_id == TENANT_A.tenant_id
        await db.commit()
    async with await _as(TENANT_B) as db:
        assert await db.get(User, "u-x") is None  # B can't see or sign in A's staff
    async with async_session_test() as db:
        db.add(User(id="u-sa", email="sa@x.com", hashed_password="h", is_superadmin=True))
        with pytest.raises(TenantContextMissing):
            await db.flush()  # no tenant and no system scope
    async with async_session_test() as db:
        with system_scope():
            db.add(User(id="u-sa", email="sa@x.com", hashed_password="h", is_superadmin=True))
            await db.commit()
            assert (await db.get(User, "u-sa")).tenant_id is None


@pytest.mark.asyncio
async def test_database_refuses_cross_restaurant_references(data):
    """Composite FKs: even with the ORM guard bypassed, A's row can't point at B's."""
    async with async_session_test() as db:
        with system_scope():
            db.add(MenuItem(category_id="b-cat", name="x", price=1, tenant_id=TENANT_A.tenant_id))
            with pytest.raises(IntegrityError):
                await db.flush()


@pytest.mark.asyncio
async def test_request_context_wins_over_session_binding(data):
    async with await _as(TENANT_B) as db:
        with tenant_scope(TENANT_A):
            assert (await db.execute(select(Order.id))).scalars().all() == ["a-o"]
