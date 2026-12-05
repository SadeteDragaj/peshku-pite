"""Tablio platform (super-admin): every restaurant. Full console is Phase 7.

Only platform tokens (``sa`` claim, from signing in without naming a restaurant) of users
with ``is_superadmin`` get in. Reads across restaurants are a deliberate ``system_scope``.
"""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_db, require_superadmin
from app.core.tenant import system_scope
from app.models.order import Order
from app.models.tenant import Branch, Membership, Restaurant
from app.models.user import User

router = APIRouter(dependencies=[Depends(require_superadmin)])


class PlatformMe(BaseModel):
    id: str
    email: str
    full_name: str


class PlatformRestaurant(BaseModel):
    id: str
    name: str
    slug: str
    status: str
    plan: str
    is_demo: bool
    created_at: datetime
    branches: int
    members: int
    orders: int


@router.get("/me", response_model=PlatformMe, summary="The signed-in platform admin")
async def platform_me(user: User = Depends(require_superadmin)):
    return PlatformMe(id=user.id, email=user.email, full_name=user.full_name)


@router.get("/restaurants", response_model=list[PlatformRestaurant], summary="Every restaurant on Tablio")
async def restaurants(db: AsyncSession = Depends(get_db)):
    with system_scope():
        rows = (await db.execute(select(Restaurant).order_by(Restaurant.created_at))).scalars().all()

        async def counts(model) -> dict[str, int]:
            q = select(model.restaurant_id, func.count(model.id)).group_by(model.restaurant_id)
            return dict((await db.execute(q)).all())

        branches = await counts(Branch)
        members = await counts(Membership)
        orders = await counts(Order)
    return [
        PlatformRestaurant(
            id=r.id,
            name=r.name,
            slug=r.slug,
            status=r.status,
            plan=r.plan,
            is_demo=r.is_demo,
            created_at=r.created_at,
            branches=branches.get(r.id, 0),
            members=members.get(r.id, 0),
            orders=orders.get(r.id, 0),
        )
        for r in rows
    ]
