"""Authentication: login, token refresh, whoami.

Users are global; a staff token is always for one restaurant (claims ``rid`` + ``rs`` slug,
and the ``role`` of the user's membership there). A platform super-admin signing in without
naming a restaurant gets a platform token instead (claim ``sa``, no restaurant), which only
``/api/platform`` accepts. There is no self-registration: people join through an invite or
are added by an owner/manager – or sign up a new restaurant (``/api/onboarding/signup``).
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, authenticate, get_db
from app.core.permissions import ROLE_PERMS
from app.core.security import create_access_token, create_refresh_token, decode_token, verify_password
from app.core.tenant import system_scope
from app.models.tenant import Membership, Restaurant
from app.models.user import User
from app.schemas.auth import LoginRequest, MeResponse, RefreshRequest, RestaurantBrief, TokenResponse

router = APIRouter()


async def _pick_membership(db: AsyncSession, user: User, slug: str | None) -> tuple[Membership, Restaurant]:
    """The membership to sign in with: the requested restaurant, else the user's first one."""
    # Deliberate bypass: we don't know the restaurant yet, and only read this user's own rows.
    with system_scope():
        query = (
            select(Membership, Restaurant)
            .join(Restaurant, Restaurant.id == Membership.restaurant_id)
            .where(Membership.user_id == user.id, Membership.active.is_(True))
            .order_by(Membership.created_at)
        )
        if slug:
            query = query.where(Restaurant.slug == slug)
        row = (await db.execute(query.limit(1))).first()
    if row is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    return row[0], row[1]


def _token_pair(user: User, membership: Membership, restaurant: Restaurant) -> TokenResponse:
    claims = {
        "sub": user.id,
        "rid": restaurant.id,
        "rs": restaurant.slug,
        "role": membership.role,
        "bids": list(membership.branch_ids or []),
    }
    return TokenResponse(
        access_token=create_access_token(claims),
        refresh_token=create_refresh_token(claims),
        role=membership.role,
        restaurant_slug=restaurant.slug,
    )


def _platform_pair(user: User) -> TokenResponse:
    claims = {"sub": user.id, "sa": True, "role": "superadmin"}
    return TokenResponse(
        access_token=create_access_token(claims),
        refresh_token=create_refresh_token(claims),
        role="superadmin",
        restaurant_slug="",
    )


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    """Sign in by email + password (optionally into a specific restaurant)."""
    user = (await db.execute(select(User).where(User.email == body.email.lower()))).scalar_one_or_none()
    if not user or not user.active or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if user.is_superadmin and not body.restaurant:
        return _platform_pair(user)
    membership, restaurant = await _pick_membership(db, user, body.restaurant)
    return _token_pair(user, membership, restaurant)


@router.post("/refresh", response_model=TokenResponse)
async def refresh(body: RefreshRequest, db: AsyncSession = Depends(get_db)):
    """Exchange a refresh token for a new pair, re-checking the membership.

    Pre-tenancy refresh tokens (no ``rs`` claim) sign into the user's first restaurant.
    """
    payload = decode_token(body.refresh_token)
    if payload is None or payload.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
    user = await db.get(User, payload.get("sub"))
    if user is None or not user.active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    if payload.get("sa"):
        if not user.is_superadmin:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
        return _platform_pair(user)
    membership, restaurant = await _pick_membership(db, user, payload.get("rs"))
    return _token_pair(user, membership, restaurant)


@router.get("/me", response_model=MeResponse)
async def me(principal: Principal = Depends(authenticate)):
    """The signed-in staff member (or paired kitchen display), their role and restaurant."""
    r = principal.restaurant
    who = principal.user
    return MeResponse(
        id=principal.id,
        email=who.email if who else "",
        full_name=who.full_name if who else (principal.device.name or "Kitchen display"),
        role=principal.role,
        restaurant=RestaurantBrief(
            id=r.id, slug=r.slug, name=r.name, status=r.status, live=r.live_at is not None, is_demo=r.is_demo
        ),
        created_at=who.created_at if who else principal.device.created_at,
        permissions=sorted(ROLE_PERMS.get(principal.role, ())),
        branch_ids=list(principal.branch_ids),
        is_device=who is None,
        support_until=principal.support.expires_at if principal.support else None,
    )
