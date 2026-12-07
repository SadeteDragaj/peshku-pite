"""Tablio platform (super-admin): every restaurant, platform metrics, plans and support access.

Only platform tokens (``sa`` claim, from signing in without naming a restaurant) of users
with ``is_superadmin`` get in. Reads *across* restaurants (the list, the metrics) are a
deliberate ``system_scope``. Anything about *one* restaurant first binds the request to it
(``_bind``) – from then on the usual tenant isolation applies, and the audit entries land in
that restaurant's own log.

Plan / status changes go through ``app.services.billing.apply_change`` – the same path a
billing provider's webhook will use later.
"""

import hashlib
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import onboarding
from app.core.config import settings
from app.core.deps import get_db, require_superadmin
from app.core.security import Role, create_access_token
from app.core.tenant import TenantContext, set_tenant, system_scope, tenant_scope
from app.models.order import Order
from app.models.tenant import (
    AuditLog,
    Branch,
    Invite,
    Membership,
    Restaurant,
    RestaurantStatus,
    SupportSession,
)
from app.models.user import User
from app.services import billing, demo, mailer, plans
from app.services.support import SupportRead, support_emails, support_read

router = APIRouter(dependencies=[Depends(require_superadmin)])
log = logging.getLogger("tablio.platform")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt  # SQLite hands back naive UTC


def _aware(dt: datetime | None) -> datetime | None:
    return None if dt is None else _utc(dt)


def _month_start(now: datetime) -> datetime:
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


# --------------------------------------------------------------------------- schemas
class PlatformMe(BaseModel):
    id: str
    email: str
    full_name: str


class PlanRead(BaseModel):
    key: str
    name: str
    monthly_eur: int
    branches: int | None
    tables: int | None


class PlatformRestaurant(BaseModel):
    id: str
    name: str
    slug: str
    status: str
    plan: str
    is_demo: bool
    live: bool
    created_at: datetime
    trial_ends_at: datetime | None
    branches: int
    members: int
    orders: int
    orders_month: int
    last_activity_at: datetime | None
    owner_email: str
    mrr: int  # what it adds to MRR, EUR / month


class Metrics(BaseModel):
    active_tenants: int  # trial or paying, not suspended, not demo
    paying_tenants: int
    trial_tenants: int
    suspended_tenants: int
    new_this_month: int
    total_orders: int
    orders_month: int
    mrr: int  # EUR / month, from each paying restaurant's plan
    currency: str = "EUR"
    by_plan: dict[str, int]


class Person(BaseModel):
    id: str
    full_name: str
    email: str
    last_seen_at: datetime | None


class AuditRead(BaseModel):
    id: str
    action: str
    who: str
    created_at: datetime
    data: dict


class RestaurantDetail(PlatformRestaurant):
    timezone: str
    currency: str
    default_language: str
    live_at: datetime | None
    plan_info: PlanRead
    owners: list[Person]
    support_sessions: list[SupportRead]
    audit: list[AuditRead]


class PlanChange(BaseModel):
    plan: str
    # Mark as paying ("active") or back on trial at the same time (manual invoicing for now)
    status: Literal["trial", "active"] | None = None
    reason: str = Field(default="", max_length=300)


class TrialExtension(BaseModel):
    days: int = Field(ge=1, le=90)
    reason: str = Field(default="", max_length=300)


class Suspension(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


class SupportStart(BaseModel):
    reason: str = Field(min_length=10, max_length=300)
    minutes: int = Field(default=60, ge=15)


class SupportGrant(BaseModel):
    session: SupportRead
    access_token: str  # owner's view of the restaurant until the session ends; no refresh token
    restaurant_slug: str


# --------------------------------------------------------------------------- helpers
async def _bind(db: AsyncSession, restaurant_id: str) -> Restaurant:
    """Load one restaurant and bind this request to it (tenant isolation applies from here)."""
    restaurant = await db.get(Restaurant, restaurant_id)
    if restaurant is None:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    set_tenant(TenantContext(restaurant_id=restaurant.id, slug=restaurant.slug, timezone=restaurant.timezone))
    return restaurant


async def _rows(db: AsyncSession) -> list[PlatformRestaurant]:
    now = _now()
    month = _month_start(now)
    with system_scope():  # deliberate: the platform list spans every restaurant
        restaurants = (await db.execute(select(Restaurant).order_by(Restaurant.created_at))).scalars().all()

        async def per_restaurant(query) -> dict:
            return dict((await db.execute(query)).all())

        branches = await per_restaurant(
            select(Branch.restaurant_id, func.count(Branch.id)).group_by(Branch.restaurant_id)
        )
        members = await per_restaurant(
            select(Membership.restaurant_id, func.count(Membership.id))
            .where(Membership.active.is_(True))
            .group_by(Membership.restaurant_id)
        )
        orders = await per_restaurant(select(Order.restaurant_id, func.count(Order.id)).group_by(Order.restaurant_id))
        orders_month = await per_restaurant(
            select(Order.restaurant_id, func.count(Order.id))
            .where(Order.created_at >= month)
            .group_by(Order.restaurant_id)
        )
        last = [
            await per_restaurant(select(Order.restaurant_id, func.max(Order.created_at)).group_by(Order.restaurant_id)),
            await per_restaurant(
                select(Membership.restaurant_id, func.max(Membership.last_seen_at)).group_by(Membership.restaurant_id)
            ),
            await per_restaurant(
                select(AuditLog.restaurant_id, func.max(AuditLog.created_at)).group_by(AuditLog.restaurant_id)
            ),
        ]
        owners: dict[str, str] = {}
        for rid, email in (
            await db.execute(
                select(Membership.restaurant_id, User.email)
                .join(User, User.id == Membership.user_id)
                .where(Membership.role == Role.OWNER, Membership.active.is_(True))
                .order_by(Membership.created_at)
            )
        ).all():
            owners.setdefault(rid, email)

    def last_activity(rid: str) -> datetime | None:
        seen = [_utc(m[rid]) for m in last if m.get(rid) is not None]
        return max(seen) if seen else None

    return [
        PlatformRestaurant(
            id=r.id,
            name=r.name,
            slug=r.slug,
            status=r.status,
            plan=r.plan,
            is_demo=r.is_demo,
            live=r.live_at is not None,
            created_at=r.created_at,
            trial_ends_at=r.trial_ends_at,
            branches=branches.get(r.id, 0),
            members=members.get(r.id, 0),
            orders=orders.get(r.id, 0),
            orders_month=orders_month.get(r.id, 0),
            last_activity_at=last_activity(r.id),
            owner_email=owners.get(r.id, ""),
            mrr=plans.mrr_of(r),
        )
        for r in restaurants
    ]


async def _owners(db: AsyncSession) -> list[Person]:
    """Owners of the restaurant this request is bound to."""
    rows = (
        await db.execute(
            select(User, Membership)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.role == Role.OWNER, Membership.active.is_(True), User.active.is_(True))
            .order_by(Membership.created_at)
        )
    ).all()
    return [Person(id=u.id, full_name=u.full_name, email=u.email, last_seen_at=m.last_seen_at) for u, m in rows]


# --------------------------------------------------------------------------- read
@router.get("/me", response_model=PlatformMe, summary="The signed-in platform admin")
async def platform_me(user: User = Depends(require_superadmin)):
    return PlatformMe(id=user.id, email=user.email, full_name=user.full_name)


@router.get("/plans", response_model=list[PlanRead], summary="Plans and their monthly price")
async def list_plans():
    return [PlanRead(**p.as_dict()) for p in plans.PLANS.values()]


@router.get("/restaurants", response_model=list[PlatformRestaurant], summary="Every restaurant on Tablio")
async def restaurants(db: AsyncSession = Depends(get_db)):
    return await _rows(db)


@router.get("/metrics", response_model=Metrics, summary="Active restaurants, orders and MRR")
async def metrics(db: AsyncSession = Depends(get_db)):
    rows = await _rows(db)
    month = _month_start(_now())
    real = [r for r in rows if not r.is_demo]
    by_plan: dict[str, int] = {}
    for r in real:
        if r.status != RestaurantStatus.SUSPENDED:
            by_plan[r.plan] = by_plan.get(r.plan, 0) + 1
    return Metrics(
        active_tenants=sum(r.status != RestaurantStatus.SUSPENDED for r in real),
        paying_tenants=sum(r.status == RestaurantStatus.ACTIVE for r in real),
        trial_tenants=sum(r.status == RestaurantStatus.TRIAL for r in real),
        suspended_tenants=sum(r.status == RestaurantStatus.SUSPENDED for r in real),
        new_this_month=sum(_utc(r.created_at) >= month for r in real),
        total_orders=sum(r.orders for r in real),
        orders_month=sum(r.orders_month for r in real),
        mrr=sum(r.mrr for r in real),
        by_plan=by_plan,
    )


@router.get("/restaurants/{restaurant_id}", response_model=RestaurantDetail, summary="One restaurant in detail")
async def restaurant_detail(restaurant_id: str, db: AsyncSession = Depends(get_db)):
    row = next((r for r in await _rows(db) if r.id == restaurant_id), None)
    restaurant = await _bind(db, restaurant_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    sessions = (
        (await db.execute(select(SupportSession).order_by(SupportSession.started_at.desc()).limit(10))).scalars().all()
    )
    audit = (await db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(30))).scalars().all()
    emails = await support_emails(db, {s.admin_id for s in sessions} | {a.user_id for a in audit if a.user_id})
    return RestaurantDetail(
        **row.model_dump(),
        timezone=restaurant.timezone,
        currency=restaurant.currency,
        default_language=restaurant.default_language,
        live_at=restaurant.live_at,
        plan_info=PlanRead(**plans.plan_of(restaurant.plan).as_dict()),
        owners=await _owners(db),
        support_sessions=[support_read(s, emails) for s in sessions],
        audit=[
            AuditRead(
                id=a.id,
                action=a.action,
                who=emails.get(a.user_id or "", ""),
                created_at=a.created_at,
                data=a.data or {},
            )
            for a in audit
        ],
    )


# --------------------------------------------------------------------------- plan & status
@router.put("/restaurants/{restaurant_id}/plan", response_model=RestaurantDetail, summary="Change the plan")
async def change_plan(
    restaurant_id: str, body: PlanChange, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    if body.plan not in plans.PLANS:
        raise HTTPException(status_code=422, detail=f"plan must be one of: {', '.join(plans.PLANS)}")
    restaurant = await _bind(db, restaurant_id)
    if restaurant.status == RestaurantStatus.SUSPENDED and body.status:
        raise HTTPException(status_code=409, detail="Reactivate the restaurant first")
    change = billing.Change("plan_changed", plan=body.plan, status=body.status, reason=body.reason)
    await billing.apply_change(db, restaurant, change, by_user_id=admin.id)
    await db.commit()
    return await restaurant_detail(restaurant_id, db)


@router.post("/restaurants/{restaurant_id}/trial", response_model=RestaurantDetail, summary="Extend the free trial")
async def extend_trial(
    restaurant_id: str,
    body: TrialExtension,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_superadmin),
):
    restaurant = await _bind(db, restaurant_id)
    if restaurant.status == RestaurantStatus.ACTIVE:
        raise HTTPException(status_code=409, detail="This restaurant is already paying – no trial to extend")
    start = max(_now(), _aware(restaurant.trial_ends_at) or _now())
    change = billing.Change("trial_extended", trial_ends_at=start + timedelta(days=body.days), reason=body.reason)
    await billing.apply_change(db, restaurant, change, by_user_id=admin.id)
    await db.commit()
    return await restaurant_detail(restaurant_id, db)


@router.post("/restaurants/{restaurant_id}/suspend", response_model=RestaurantDetail, summary="Suspend a restaurant")
async def suspend(
    restaurant_id: str, body: Suspension, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    """Guests can no longer open its menu and staff can't use it (they see why). Nothing is deleted."""
    restaurant = await _bind(db, restaurant_id)
    if restaurant.status == RestaurantStatus.SUSPENDED:
        raise HTTPException(status_code=409, detail="Already suspended")
    restaurant.settings = {**(restaurant.settings or {}), "status_before_suspend": restaurant.status}
    change = billing.Change("suspended", status=RestaurantStatus.SUSPENDED, reason=body.reason)
    await billing.apply_change(db, restaurant, change, by_user_id=admin.id)
    await db.commit()
    return await restaurant_detail(restaurant_id, db)


@router.post("/restaurants/{restaurant_id}/reactivate", response_model=RestaurantDetail, summary="Undo a suspension")
async def reactivate(restaurant_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)):
    restaurant = await _bind(db, restaurant_id)
    if restaurant.status != RestaurantStatus.SUSPENDED:
        raise HTTPException(status_code=409, detail="Not suspended")
    rest = dict(restaurant.settings or {})
    previous = rest.pop("status_before_suspend", None)
    if previous not in (RestaurantStatus.TRIAL, RestaurantStatus.ACTIVE):
        trial = _aware(restaurant.trial_ends_at)
        previous = RestaurantStatus.TRIAL if trial and trial > _now() else RestaurantStatus.ACTIVE
    restaurant.settings = rest
    await billing.apply_change(db, restaurant, billing.Change("reactivated", status=previous), by_user_id=admin.id)
    await db.commit()
    return await restaurant_detail(restaurant_id, db)


# --------------------------------------------------------------------------- support access
@router.post(
    "/restaurants/{restaurant_id}/support",
    response_model=SupportGrant,
    status_code=201,
    summary="Open time-limited support access (owners are emailed; everything is audited)",
)
async def start_support(
    restaurant_id: str,
    body: SupportStart,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_superadmin),
):
    if body.minutes > settings.SUPPORT_MAX_MINUTES:
        raise HTTPException(status_code=422, detail=f"At most {settings.SUPPORT_MAX_MINUTES} minutes")
    restaurant = await _bind(db, restaurant_id)
    now = _now()
    # One open session per admin and restaurant: a new one replaces the old
    for old in (
        await db.execute(
            select(SupportSession).where(SupportSession.admin_id == admin.id, SupportSession.ended_at.is_(None))
        )
    ).scalars():
        old.ended_at, old.ended_by = now, admin.id
    session = SupportSession(
        admin_id=admin.id, reason=body.reason.strip(), expires_at=now + timedelta(minutes=body.minutes)
    )
    db.add(session)
    await db.flush()
    db.add(
        AuditLog(
            user_id=admin.id,
            action="support_access_started",
            entity="support_session",
            entity_id=session.id,
            data={"reason": session.reason, "minutes": body.minutes, "admin": admin.email},
        )
    )
    owners = await _owners(db)
    until = session.expires_at.strftime("%Y-%m-%d %H:%M UTC")
    session.owners_notified = await mailer.send(
        [o.email for o in owners],
        f"Tablio support has access to {restaurant.name} until {until}",
        f"Ekipi i Tablio-s ({admin.email}) ka qasje në panelin e „{restaurant.name}” deri më {until}.\n"
        f"Arsyeja: {session.reason}\n"
        f"Çdo ndryshim regjistrohet. Mund ta ndërprisni qasjen te Abonimi në panel.\n\n"
        f"Tablio support ({admin.email}) can access the “{restaurant.name}” admin until {until}.\n"
        f"Reason: {session.reason}\n"
        f"Every change is logged. You can end this access any time under Subscription in your admin.\n",
        demo=restaurant.is_demo,
    )
    await db.commit()
    token = create_access_token(
        {"sub": admin.id, "rid": restaurant.id, "rs": restaurant.slug, "role": Role.OWNER, "sup": session.id},
        expires_delta=timedelta(minutes=body.minutes),
    )
    return SupportGrant(
        session=support_read(session, {admin.id: admin.email}), access_token=token, restaurant_slug=restaurant.slug
    )


@router.post(
    "/restaurants/{restaurant_id}/support/{session_id}/end",
    response_model=SupportRead,
    summary="End a support session now",
)
async def end_support(
    restaurant_id: str, session_id: str, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    await _bind(db, restaurant_id)
    session = await db.get(SupportSession, session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Support session not found")
    if session.ended_at is None:
        session.ended_at, session.ended_by = _now(), admin.id
        db.add(
            AuditLog(user_id=admin.id, action="support_access_ended", entity="support_session", entity_id=session.id)
        )
        await db.commit()
    return support_read(session, await support_emails(db, {session.admin_id}))


# --------------------------------------------------------------------------- the sales demo
class DemoReset(BaseModel):
    reset_at: datetime
    orders: int


class FromDemo(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    slug: str = Field(min_length=3, max_length=50)
    owner_name: str = Field(default="", max_length=120)
    owner_email: EmailStr
    default_language: Literal["sq", "en"] = "sq"


class FromDemoResult(BaseModel):
    id: str
    slug: str
    dishes: int
    invite_url: str  # the owner sets a password (or uses theirs) and lands in the set-up wizard
    owner_emailed: bool


@router.post("/demo/reset", response_model=DemoReset, summary="Rebuild the demo restaurant now")
async def reset_demo_now(db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)):
    restaurant = await demo.get_demo(db)
    if restaurant is None:
        restaurant = await demo.ensure_demo(db)
        result = {"reset_at": _now(), "orders": 0}
    else:
        set_tenant(demo.ctx_for(restaurant))
        result = await demo.reset_demo(db, restaurant)
    log.info("demo reset by platform admin", extra={"admin": admin.email})
    return DemoReset(reset_at=result["reset_at"], orders=result["orders"])


@router.post(
    "/restaurants/from-demo",
    response_model=FromDemoResult,
    status_code=201,
    summary="Create a restaurant with the demo's menu as its starting point",
)
async def create_from_demo(
    body: FromDemo, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    source = await demo.get_demo(db)
    if source is None:
        raise HTTPException(status_code=409, detail="The demo restaurant doesn't exist yet")
    slug = body.slug.strip().lower()
    problem = onboarding.slug_problem(slug) or ("taken" if await onboarding._taken(db, slug) else None)
    if problem:
        raise HTTPException(
            status_code=409, detail={"code": f"slug_{problem}", "suggestion": await onboarding._suggest(db, slug)}
        )
    now = _now()
    restaurant = Restaurant(
        id=str(uuid.uuid4()),
        name=body.name.strip(),
        slug=slug,
        status=RestaurantStatus.TRIAL,
        plan=plans.DEFAULT_PLAN,
        trial_ends_at=now + timedelta(days=settings.TRIAL_DAYS),
        default_language=body.default_language,
        branding={},
        settings={"onboarding": {"step": 3, "started_at": now.isoformat(), "from_demo": True}},
    )
    db.add(restaurant)
    await db.flush()
    restaurant.live_at = None  # the owner goes live at the end of the wizard
    ctx = TenantContext(restaurant_id=restaurant.id, slug=slug, timezone=restaurant.timezone)
    with tenant_scope(ctx):
        db.add(Branch(id=str(uuid.uuid4()), name=restaurant.name, slug="main"))
        await db.flush()
    dishes = await demo.copy_menu(db, source, ctx)
    token = secrets.token_urlsafe(32)
    email = body.owner_email.lower()
    with tenant_scope(ctx):
        db.add(
            Invite(
                email=email,
                role=Role.OWNER,
                branch_ids=[],
                token_hash=hashlib.sha256(token.encode()).hexdigest(),
                invited_by=admin.id,
                expires_at=now + timedelta(days=14),
            )
        )
        await billing.apply_change(
            db,
            restaurant,
            billing.Change(
                "signup", plan=restaurant.plan, status=restaurant.status, trial_ends_at=restaurant.trial_ends_at
            ),
            by_user_id=admin.id,
            source="from_demo",
        )
        db.add(
            AuditLog(
                user_id=admin.id, action="created_from_demo", entity="restaurant", entity_id=restaurant.id,
                data={"dishes": dishes, "owner_email": email},
            )
        )  # fmt: skip
        await db.commit()
    url = f"{settings.PUBLIC_APP_URL}/invite/{token}"
    sent = await mailer.send(
        [email],
        f"{restaurant.name} në Tablio – vendosni fjalëkalimin",
        f"Përshëndetje {body.owner_name or ''},\n\n"
        f"Ekipi i Tablio-s përgatiti restorantin „{restaurant.name}” me një meny fillestare "
        f"që e ndryshoni si të doni.\n"
        f"Hapeni këtu (lidhja vlen 14 ditë): {url}\n\n"
        f"Tablio has set up “{restaurant.name}” with a starter menu. Open the link above to set your "
        f"password and finish the set-up.\n",
    )
    return FromDemoResult(id=restaurant.id, slug=slug, dishes=dishes, invite_url=url, owner_emailed=sent)
