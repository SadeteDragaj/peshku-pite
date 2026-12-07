"""The sales demo, public: what it is and a one-click sign-in per role.

``GET /api/demo`` names the demo restaurant, its roles and the guest tablet link of table 7.
``POST /api/demo/login`` signs in as the demo's owner, manager, waiter or kitchen – only ever
into the demo restaurant (``is_demo``), never anywhere else. In the demo, what could lock
visitors out or reach real people is read-only (``app.core.deps.DEMO_READ_ONLY``), and the
whole restaurant is rebuilt every night.
"""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import _token_pair
from app.core.deps import get_db
from app.core.tenant import tenant_scope
from app.models.table import Table
from app.models.tenant import Membership
from app.models.user import User
from app.schemas.auth import TokenResponse
from app.services import demo

router = APIRouter()

TOUR_TABLE = 7
ROLE_LABEL = {"owner": "Pronari", "manager": "Menaxheri", "waiter": "Kamarieri", "kitchen": "Kuzhina"}


class DemoRole(BaseModel):
    role: str
    label: str
    full_name: str


class DemoInfo(BaseModel):
    slug: str
    name: str
    roles: list[DemoRole]
    guest_path: str  # table 7's tablet, already linked (key included)
    reset_at: datetime | None


class DemoLogin(BaseModel):
    role: Literal["owner", "manager", "waiter", "kitchen"]


async def _demo(db: AsyncSession):
    restaurant = await demo.get_demo(db)
    if restaurant is None or not restaurant.is_demo:
        raise HTTPException(status_code=404, detail="The demo is not set up")
    return restaurant


@router.get("", response_model=DemoInfo, summary="The demo restaurant and its roles (public)")
async def demo_info(db: AsyncSession = Depends(get_db)):
    restaurant = await _demo(db)
    with tenant_scope(demo.ctx_for(restaurant)):
        table = (await db.execute(select(Table).where(Table.number == TOUR_TABLE))).scalar_one_or_none()
    reset_at = (restaurant.settings or {}).get("demo", {}).get("reset_at")
    return DemoInfo(
        slug=restaurant.slug,
        name=restaurant.name,
        roles=[DemoRole(role=p.role, label=ROLE_LABEL[p.role], full_name=p.full_name) for p in demo.STAFF if p.login],
        guest_path=f"/{restaurant.slug}/t/{TOUR_TABLE}?key={table.device_key}" if table else f"/{restaurant.slug}",
        reset_at=datetime.fromisoformat(reset_at) if reset_at else None,
    )


@router.post("/login", response_model=TokenResponse, summary="Sign in to the demo as a role (public)")
async def demo_login(body: DemoLogin, db: AsyncSession = Depends(get_db)):
    restaurant = await _demo(db)
    person = next(p for p in demo.STAFF if p.login and p.role == body.role)
    user = await db.get(User, demo.person_id(person.key))
    with tenant_scope(demo.ctx_for(restaurant)):
        membership = (
            await db.execute(select(Membership).where(Membership.user_id == demo.person_id(person.key)))
        ).scalar_one_or_none()
    if user is None or membership is None or not membership.active:
        raise HTTPException(status_code=503, detail="The demo is being rebuilt – try again in a minute")
    return _token_pair(user, membership, restaurant)
