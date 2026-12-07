"""Self sign-up and the owner's set-up wizard.

Seven steps: 1 account → 2 restaurant info + unique address (slug) → 3 branding → 4 first
categories & dishes → 5 tables & zones → 6 print QR codes → 7 go live.

Steps 1–2 are one call, ``POST /signup``: the person, the restaurant (on a free trial), its
first branch and the owner membership are created together, and the owner is signed in.
Steps 3–6 use the regular owner endpoints (branding, menu, tables, QR PDF); this router only
remembers where the owner is (``PUT /step``) and reports what is done (``GET /status``).
Until ``POST /go-live`` guests can open the menu but not order.
"""

import re
import time
import unicodedata
import uuid
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Literal
from zoneinfo import available_timezones

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import _token_pair
from app.core.config import settings
from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.security import Role, hash_password, verify_password
from app.core.tenant import TenantContext, set_tenant
from app.models.menu import MenuCategory, MenuItem
from app.models.table import Table
from app.models.tenant import RESERVED_SLUGS, AuditLog, Branch, Membership, Restaurant, RestaurantStatus, Zone
from app.models.user import User
from app.schemas.auth import TokenResponse
from app.services import billing, mailer, plans

router = APIRouter()

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,48})[a-z0-9]$")
_TIMEZONES = available_timezones()
STEPS = 7


# --------------------------------------------------------------------------- slug
def slugify(text: str) -> str:
    """'Furra e Lagjes – Tiranë' → 'furra-e-lagjes-tirane'."""
    text = unicodedata.normalize("NFKD", text.lower()).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:50].strip("-")


def slug_problem(slug: str) -> str | None:
    if not SLUG_RE.match(slug) or "--" in slug:
        return "invalid"
    if slug in RESERVED_SLUGS:
        return "reserved"
    return None


async def _taken(db: AsyncSession, slug: str) -> bool:
    return (await db.execute(select(Restaurant.id).where(Restaurant.slug == slug))).first() is not None


async def _suggest(db: AsyncSession, base: str) -> str:
    base = (base if not slug_problem(base) else slugify(base)) or "restorant"
    if len(base) < 3:
        base = f"{base}-restorant"
    candidates = [base] + [f"{base[:46]}-{n}" for n in range(2, 50)]
    for c in candidates:
        if not slug_problem(c) and not await _taken(db, c):
            return c
    return f"{base[:40]}-{uuid.uuid4().hex[:6]}"


class SlugCheck(BaseModel):
    slug: str
    available: bool
    reason: Literal["", "invalid", "reserved", "taken"] = ""
    suggestion: str = ""


@router.get("/slug", response_model=SlugCheck, summary="Is this restaurant address free? (public)")
async def check_slug(
    slug: str = Query(default="", max_length=80),
    name: str = Query(default="", max_length=160),
    db: AsyncSession = Depends(get_db),
):
    """Give ``slug`` to check it, or only ``name`` to get a free address made from the name."""
    wanted = slug.strip().lower() or slugify(name)
    if not wanted:
        return SlugCheck(slug="", available=False, reason="invalid")
    reason = slug_problem(wanted) or ("taken" if await _taken(db, wanted) else "")
    return SlugCheck(
        slug=wanted, available=not reason, reason=reason, suggestion=await _suggest(db, wanted) if reason else ""
    )


# --------------------------------------------------------------------------- sign-up
class Signup(BaseModel):
    # Step 1 – the owner's account
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    # Step 2 – the restaurant
    restaurant_name: str = Field(min_length=2, max_length=160)
    slug: str = Field(min_length=3, max_length=50)
    address: str = Field(default="", max_length=200)
    currency: Literal["EUR", "ALL", "USD", "GBP", "CHF"] = "EUR"
    default_language: Literal["sq", "en"] = "sq"
    timezone: str = "Europe/Tirane"

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str) -> str:
        if v not in _TIMEZONES:
            raise ValueError("unknown time zone")
        return v

    @field_validator("full_name", "restaurant_name", "address")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()


# One address may create a few restaurants an hour (stops scripted sign-up floods)
SIGNUPS_PER_HOUR = 10
_recent: dict[str, deque[float]] = defaultdict(deque)


def _rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "?"
    now = time.monotonic()
    seen = _recent[ip]
    while seen and now - seen[0] > 3600:
        seen.popleft()
    if len(seen) >= SIGNUPS_PER_HOUR:
        raise HTTPException(status_code=429, detail="Too many sign-ups from this address – try again later")
    seen.append(now)


@router.post(
    "/signup",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a restaurant and its owner account, and sign in (public)",
)
async def signup(body: Signup, request: Request, db: AsyncSession = Depends(get_db)):
    slug = body.slug.strip().lower()
    problem = slug_problem(slug) or ("taken" if await _taken(db, slug) else None)
    if problem:
        raise HTTPException(status_code=409, detail={"code": f"slug_{problem}", "suggestion": await _suggest(db, slug)})
    email = body.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is not None and (not user.active or not verify_password(body.password, user.hashed_password)):
        # Someone who already works at a restaurant can add their own with their password
        raise HTTPException(status_code=409, detail={"code": "email_registered"})
    _rate_limit(request)

    now = datetime.now(timezone.utc)
    restaurant = Restaurant(
        id=str(uuid.uuid4()),
        name=body.restaurant_name,
        slug=slug,
        status=RestaurantStatus.TRIAL,
        plan=plans.DEFAULT_PLAN,
        trial_ends_at=now + timedelta(days=settings.TRIAL_DAYS),
        timezone=body.timezone,
        currency=body.currency,
        default_language=body.default_language,
        branding={"address": body.address} if body.address else {},
        settings={"onboarding": {"step": 3, "started_at": now.isoformat()}},
    )
    db.add(restaurant)
    if user is None:
        user = User(
            id=str(uuid.uuid4()),
            email=email,
            full_name=body.full_name,
            hashed_password=hash_password(body.password),
            role=Role.OWNER,
        )
        db.add(user)
    try:
        await db.flush()
    except IntegrityError as e:  # the same address was taken a moment ago
        await db.rollback()
        raise HTTPException(
            status_code=409, detail={"code": "slug_taken", "suggestion": await _suggest(db, slug)}
        ) from e

    # Guests can't order until "Go live". (Set after the insert: on insert, None means "use the
    # column default", which makes every other new restaurant live from the start.)
    restaurant.live_at = None
    # The new restaurant is this request's tenant from here on
    set_tenant(TenantContext(restaurant_id=restaurant.id, slug=slug, timezone=body.timezone))
    db.add(Branch(id=str(uuid.uuid4()), name=body.restaurant_name, slug="main", address=body.address))
    membership = Membership(user_id=user.id, role=Role.OWNER)
    db.add(membership)
    await billing.apply_change(
        db,
        restaurant,
        billing.Change(
            "signup", plan=restaurant.plan, status=restaurant.status, trial_ends_at=restaurant.trial_ends_at
        ),
        by_user_id=user.id,
        source="signup",
    )
    await db.commit()
    await mailer.send(
        [email],
        f"Mirë se erdhët në Tablio – {restaurant.name}",
        f"Përshëndetje {body.full_name},\n\n"
        f"Restoranti juaj „{restaurant.name}” u krijua: {settings.PUBLIC_APP_URL}/{slug}/onboarding\n"
        f"Prova falas zgjat {settings.TRIAL_DAYS} ditë.\n\n"
        f"Welcome to Tablio – your restaurant “{restaurant.name}” is ready to set up "
        f"({settings.TRIAL_DAYS}-day free trial).\n",
    )
    return _token_pair(user, membership, restaurant)


# --------------------------------------------------------------------------- the wizard
class Checklist(BaseModel):
    branding: bool
    categories: int
    items: int
    zones: int
    tables: int
    qr_downloaded: bool


class OnboardingStatus(BaseModel):
    step: int
    live: bool
    live_at: datetime | None
    trial_ends_at: datetime | None
    checklist: Checklist
    can_go_live: bool
    missing: list[str]  # what still blocks "Go live": "menu", "tables"


class StepUpdate(BaseModel):
    step: int = Field(ge=1, le=STEPS)
    qr_downloaded: bool | None = None


def _progress(restaurant: Restaurant) -> dict:
    return dict((restaurant.settings or {}).get("onboarding") or {})


async def _status(db: AsyncSession, restaurant: Restaurant) -> OnboardingStatus:
    async def count(model, *where) -> int:
        return (await db.execute(select(func.count(model.id)).where(*where))).scalar_one()

    b = restaurant.branding or {}
    progress = _progress(restaurant)
    checklist = Checklist(
        branding=bool(b.get("accent") or b.get("logo_url") or b.get("font")),
        categories=await count(MenuCategory),
        items=await count(MenuItem, MenuItem.available.is_(True)),
        zones=await count(Zone),
        tables=await count(Table),
        qr_downloaded=bool(progress.get("qr_downloaded")),
    )
    missing = [k for k, ok in (("menu", checklist.items > 0), ("tables", checklist.tables > 0)) if not ok]
    live = restaurant.live_at is not None
    return OnboardingStatus(
        step=STEPS if live else int(progress.get("step") or 3),
        live=live,
        live_at=restaurant.live_at,
        trial_ends_at=restaurant.trial_ends_at,
        checklist=checklist,
        can_go_live=not missing,
        missing=missing,
    )


@router.get("/status", response_model=OnboardingStatus, summary="Where the set-up wizard is and what is done")
async def onboarding_status(db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.ONBOARDING))):
    return await _status(db, actor.restaurant)


@router.put("/step", response_model=OnboardingStatus, summary="Remember the wizard step (and the QR download)")
async def save_step(
    body: StepUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.ONBOARDING))
):
    restaurant = actor.restaurant
    progress = _progress(restaurant)
    progress["step"] = body.step
    if body.qr_downloaded:
        progress["qr_downloaded"] = True
    restaurant.settings = {**(restaurant.settings or {}), "onboarding": progress}
    await db.commit()
    return await _status(db, restaurant)


@router.post("/go-live", response_model=OnboardingStatus, summary="Open the restaurant to guests' orders")
async def go_live(db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.ONBOARDING))):
    restaurant = actor.restaurant
    current = await _status(db, restaurant)
    if current.live:
        return current
    if not current.can_go_live:
        raise HTTPException(status_code=409, detail={"code": "not_ready", "missing": current.missing})
    now = datetime.now(timezone.utc)
    restaurant.live_at = now
    restaurant.settings = {
        **(restaurant.settings or {}),
        "onboarding": {**_progress(restaurant), "step": STEPS, "live_at": now.isoformat()},
    }
    db.add(AuditLog(user_id=actor.id, action="went_live", entity="restaurant", entity_id=restaurant.id))
    await db.commit()
    if actor.user is not None and actor.support is None:
        await mailer.send(
            [actor.user.email],
            f"{restaurant.name} është live në Tablio",
            f"Mysafirët tani mund të porosisin: {settings.PUBLIC_APP_URL}/{restaurant.slug}/admin\n\n"
            f"{restaurant.name} is live – guests can order now.\n",
            demo=restaurant.is_demo,
        )
    return await _status(db, restaurant)
