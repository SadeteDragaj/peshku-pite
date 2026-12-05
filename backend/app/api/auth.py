"""Authentication: login, token refresh, whoami.

Users are global; a token is always for one restaurant (claims ``rid`` + ``rs`` slug, and
the ``role`` of the user's membership there). There is no self-registration: staff
accounts are created by a restaurant's admin (and, later, by onboarding).
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user, get_db, tenant_role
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


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    """Sign in by email + password (optionally into a specific restaurant)."""
    user = (await db.execute(select(User).where(User.email == body.email.lower()))).scalar_one_or_none()
    if not user or not user.active or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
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
    membership, restaurant = await _pick_membership(db, user, payload.get("rs"))
    return _token_pair(user, membership, restaurant)


@router.get("/me", response_model=MeResponse)
async def me(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """The signed-in staff member, their role and restaurant."""
    restaurant = await db.get(Restaurant, current_user.membership.restaurant_id)
    return MeResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        role=tenant_role(current_user) or "",
        restaurant=RestaurantBrief(id=restaurant.id, slug=restaurant.slug, name=restaurant.name),
        created_at=current_user.created_at,
    )
