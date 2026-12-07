"""Authentication: login, token refresh, whoami.

Every staff user belongs to one tenant (``User.tenant_id``, ``User.role``); their token is for
that tenant (claims ``tid`` + ``ts`` slug + ``role``). A platform super-admin gets a platform
token instead (claim ``sa``, no tenant), which only ``/api/platform`` accepts. There is no
self-registration: owners are created with ``python -m app.cli add-tenant``, other staff by an
owner or manager.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, authenticate, get_db
from app.core.permissions import ROLE_PERMS
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    token_tenant,
    verify_password,
)
from app.core.tenant import current_tenant, system_scope
from app.core.tenant_resolver import cache
from app.models.user import User
from app.schemas.auth import LoginRequest, MeResponse, RefreshRequest, RestaurantBrief, TokenResponse

router = APIRouter()


async def _signed_in(db: AsyncSession, user_id: str | None = None, email: str | None = None) -> User | None:
    """Find a user before we know their tenant – the one deliberate cross-tenant read here."""
    with system_scope():
        if email is not None:
            return (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        return await db.get(User, user_id or "")


async def _staff_pair(user: User, slug: str | None) -> TokenResponse:
    """A token pair for *user*'s tenant – if it is active and (when named) the one asked for."""
    tenant = await cache.by_id(user.tenant_id) if user.tenant_id else None
    if tenant is None or (slug and slug != tenant.slug):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if not tenant.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="tenant_inactive")
    claims = {"sub": user.id, "tid": tenant.id, "ts": tenant.slug, "role": user.role}
    return TokenResponse(
        access_token=create_access_token(claims),
        refresh_token=create_refresh_token(claims),
        role=user.role,
        restaurant_slug=tenant.slug,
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
    user = await _signed_in(db, email=body.email.lower())
    if not user or not user.active or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if user.is_superadmin:
        return _platform_pair(user)
    # Signing in on a tenant's page or host: it must be the user's own tenant
    here = current_tenant()
    return await _staff_pair(user, body.restaurant or (here.slug if here else None))


@router.post("/refresh", response_model=TokenResponse)
async def refresh(body: RefreshRequest, db: AsyncSession = Depends(get_db)):
    """Exchange a refresh token for a new pair, re-checking the user and their tenant."""
    payload = decode_token(body.refresh_token)
    if payload is None or payload.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
    user = await _signed_in(db, user_id=payload.get("sub"))
    if user is None or not user.active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    if payload.get("sa"):
        if not user.is_superadmin:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
        return _platform_pair(user)
    tenant_id, slug = token_tenant(payload)
    # Moved to another tenant or given another role since: sign in again. Tokens from before
    # multi-tenancy name no tenant at all and refresh into the user's own.
    if (tenant_id and user.tenant_id != tenant_id) or (payload.get("role") and user.role != payload.get("role")):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in again")
    return await _staff_pair(user, slug)


@router.get("/me", response_model=MeResponse)
async def me(principal: Principal = Depends(authenticate)):
    """The signed-in staff member (or paired kitchen display), their role and tenant."""
    r = principal.tenant
    who = principal.user
    return MeResponse(
        id=principal.id,
        email=who.email if who else "",
        full_name=who.full_name if who else (principal.device.name or "Kitchen display"),
        role=principal.role,
        restaurant=RestaurantBrief(id=r.id, slug=r.slug, name=r.name),
        created_at=who.created_at if who else principal.device.created_at,
        permissions=sorted(ROLE_PERMS.get(principal.role, ())),
        is_device=who is None,
    )
