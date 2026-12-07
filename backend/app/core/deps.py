"""Shared FastAPI dependencies: DB session, the caller (+ tenant), guest tenant, permissions.

Endpoints declare what they need with ``require(Perm.X)`` (``app.core.permissions``).

Staff requests are bound to the restaurant in their JWT (claim ``rid``). If the request
also names a restaurant – ``X-Restaurant`` header or a ``{slug}`` path segment – it must
match the token, otherwise 403. Guest requests are bound by the slug in the URL.

All tenant dependencies are ``async`` so the ContextVar they set is visible to the endpoint
(sync dependencies run in a thread with a copied context).
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.permissions import Perm, check
from app.core.security import Role, decode_token
from app.core.tenant import TenantContext, set_tenant
from app.db.session import async_session
from app.models.tenant import (
    AuditLog,
    Branch,
    Device,
    DeviceKind,
    Membership,
    Restaurant,
    RestaurantStatus,
    SupportSession,
)
from app.models.user import User

LAST_SEEN_EVERY = timedelta(minutes=1)

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


# ---------------------------------------------------------------------------
# DB session
# ---------------------------------------------------------------------------
async def get_db() -> AsyncSession:  # type: ignore[misc]
    async with async_session() as session:
        yield session


# ---------------------------------------------------------------------------
# Tenant helpers
# ---------------------------------------------------------------------------
async def tenant_context_for(
    db: AsyncSession,
    restaurant: Restaurant,
    branch_ids: tuple[str, ...] = (),
    allowed_branch_ids: tuple[str, ...] = (),
) -> TenantContext:
    """Bind the request to *restaurant*, limited to *branch_ids* (empty = every branch).

    New rows default to the first active branch in scope.
    """
    base = TenantContext(restaurant_id=restaurant.id, slug=restaurant.slug, timezone=restaurant.timezone)
    set_tenant(base)  # Branch is tenant-scoped: bind first, then look it up
    query = select(Branch.id).where(Branch.active.is_(True)).order_by(Branch.created_at)
    if branch_ids:
        query = query.where(Branch.id.in_(branch_ids))
    default_branch = (await db.execute(query.limit(1))).scalar_one_or_none()
    ctx = TenantContext(
        restaurant_id=restaurant.id,
        slug=restaurant.slug,
        timezone=restaurant.timezone,
        default_branch_id=default_branch,
        branch_ids=tuple(branch_ids),
        allowed_branch_ids=tuple(allowed_branch_ids),
    )
    set_tenant(ctx)
    return ctx


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail=detail, headers={"WWW-Authenticate": "Bearer"}
    )


# ---------------------------------------------------------------------------
# Who is calling: a staff member, or a paired kitchen tablet
# ---------------------------------------------------------------------------
@dataclass
class Principal:
    """The caller of a staff endpoint, in the restaurant the request is bound to."""

    role: str
    restaurant: Restaurant
    user: User | None = None  # a person signed in with email + password
    device: Device | None = None  # a paired kitchen tablet (no person)
    branch_ids: tuple[str, ...] = ()  # branches they may work in; empty = all
    # A Tablio super-admin inside the restaurant on time-limited support access (``user`` is them)
    support: SupportSession | None = None

    @property
    def id(self) -> str:
        return self.user.id if self.user is not None else self.device.id  # type: ignore[union-attr]


async def authenticate(
    request: Request,
    token: Annotated[str, Depends(oauth2_scheme)],
    db: AsyncSession = Depends(get_db),
    x_restaurant: str | None = Header(default=None, alias="X-Restaurant"),
    x_branch: str | None = Header(default=None, alias="X-Branch"),
) -> Principal:
    """Validate the token, bind the request to its restaurant (and branches) and return the caller.

    * ``X-Restaurant`` / a ``{slug}`` path segment must name the token's restaurant (else 403).
    * ``X-Branch`` (branch switcher) narrows the request to one branch the caller may use.
    """
    payload = decode_token(token)
    kind = payload.get("type") if payload else None
    if kind not in ("access", "device"):
        raise _unauthorized("Invalid or expired access token")
    restaurant_id = payload.get("rid")
    if not restaurant_id:
        raise _unauthorized("Token has no restaurant – sign in again")

    # The route and the token must name the same restaurant
    claimed_slug = payload.get("rs")
    for named in (x_restaurant, request.path_params.get("slug")):
        if named and named != claimed_slug:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a member of this restaurant")

    restaurant = await db.get(Restaurant, restaurant_id)
    if restaurant is None or restaurant.slug != claimed_slug:
        raise _unauthorized("Restaurant not found")
    await tenant_context_for(db, restaurant)

    support_id = payload.get("sup") if kind == "access" else None
    if (
        restaurant.status == RestaurantStatus.SUSPENDED
        and not support_id
        and request.url.path not in SUSPENDED_STILL_OPEN
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="restaurant_suspended")

    if support_id:
        return await _support_principal(db, request, payload, restaurant, support_id)
    if kind == "access":
        user = await db.get(User, payload.get("sub") or "")
        if user is None or not user.active:
            raise _unauthorized("User not found")
        membership = (
            await db.execute(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True)))
        ).scalar_one_or_none()
        if membership is None:
            raise _unauthorized("No longer a member of this restaurant")
        user.membership = membership
        now = datetime.now(timezone.utc)
        seen = membership.last_seen_at
        if seen is not None and seen.tzinfo is None:  # SQLite hands back naive UTC
            seen = seen.replace(tzinfo=timezone.utc)
        if seen is None or now - seen > LAST_SEEN_EVERY:
            # "Staff on shift" on the manager board; written at most once a minute per person
            membership.last_seen_at = now
            await db.commit()
        principal = Principal(
            role=membership.role, restaurant=restaurant, user=user, branch_ids=tuple(membership.branch_ids or ())
        )
    else:
        device = await db.get(Device, payload.get("did") or "")
        if device is None or device.revoked_at is not None or device.kind != DeviceKind.KITCHEN:
            raise _unauthorized("This device was unpaired – pair it again")
        principal = Principal(role=Role.KITCHEN, restaurant=restaurant, device=device, branch_ids=(device.branch_id,))

    scope = principal.branch_ids
    if x_branch:
        if scope and x_branch not in scope:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your branch")
        exists = (await db.execute(select(Branch.id).where(Branch.id == x_branch))).scalar_one_or_none()
        if exists is None:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your branch")
        scope = (x_branch,)
    if scope or principal.branch_ids:
        await tenant_context_for(db, restaurant, scope, principal.branch_ids)
    return principal


# A suspended restaurant's staff can still sign in and see why (and the owner the subscription)
SUSPENDED_STILL_OPEN = frozenset({"/api/auth/me", "/api/restaurant/billing"})
# Never done on someone else's behalf, even by Tablio support
SUPPORT_DENIED = frozenset({Perm.DELETE_RESTAURANT})
# In the public sales demo visitors can't change these (they could lock the next visitor out,
# or reach real people through invites); everything else they may try – it's rebuilt nightly
DEMO_READ_ONLY = frozenset({Perm.STAFF_MANAGE, Perm.BILLING, Perm.DELETE_RESTAURANT, Perm.MANAGE_BRANCHES})
_READ_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def _aware(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt  # SQLite hands back naive UTC


async def _support_principal(
    db: AsyncSession, request: Request, payload: dict, restaurant: Restaurant, support_id: str
) -> Principal:
    """A super-admin acting inside *restaurant* on support access: owner's view, every change audited.

    The token alone is not enough: its session must still be open (not ended by the admin or
    an owner, not expired) and belong to this admin."""
    user = await db.get(User, payload.get("sub") or "")
    session = await db.get(SupportSession, support_id)  # tenant-filtered: only this restaurant's
    now = datetime.now(timezone.utc)
    if (
        user is None
        or not user.active
        or not user.is_superadmin
        or session is None
        or session.admin_id != user.id
        or session.ended_at is not None
        or _aware(session.expires_at) <= now
    ):
        raise _unauthorized("support_access_ended")
    if request.method not in _READ_METHODS:
        db.add(
            AuditLog(
                user_id=user.id,
                action="support_request",
                entity="support_session",
                entity_id=session.id,
                data={"method": request.method, "path": request.url.path},
            )
        )
        await db.commit()
    return Principal(role=Role.OWNER, restaurant=restaurant, user=user, support=session)


async def get_current_user(principal: Principal = Depends(authenticate)) -> User:
    """The signed-in *person* (not a paired device). ``user.membership`` is their Membership here."""
    if principal.user is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Staff sign-in required")
    return principal.user


def require(*perms: Perm):
    """Dependency: the caller's role here must have every permission in *perms*.

    Usage: ``@router.get(..., dependencies=[Depends(require(Perm.REPORTS))])`` or
    ``actor: Principal = Depends(require(Perm.STAFF_MANAGE))``.
    """

    async def _require(request: Request, principal: Principal = Depends(authenticate)) -> Principal:
        for perm in perms:
            check(principal.role, perm)
            if principal.support is not None and perm in SUPPORT_DENIED:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not available on support access")
            if principal.restaurant.is_demo and perm in DEMO_READ_ONLY and request.method not in _READ_METHODS:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="demo_read_only")
        return principal

    _require.perms = perms  # type: ignore[attr-defined]  # read by the policy-coverage test
    return _require


# ---------------------------------------------------------------------------
# Guest (table tablet / QR) – binds the request to the restaurant in the URL
# ---------------------------------------------------------------------------
async def guest_restaurant(request: Request, db: AsyncSession = Depends(get_db)) -> Restaurant:
    """Restaurant from ``/api/guest/{slug}/…``. The pre-tenancy ``/api/guest/…`` routes
    (old tablet bundles) resolve to ``settings.LEGACY_TENANT_SLUG``."""
    slug = request.path_params.get("slug") or settings.LEGACY_TENANT_SLUG
    restaurant = (await db.execute(select(Restaurant).where(Restaurant.slug == slug))).scalar_one_or_none()
    if restaurant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Restaurant not found")
    if restaurant.status == RestaurantStatus.SUSPENDED:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="restaurant_unavailable")
    await tenant_context_for(db, restaurant)
    return restaurant


# ---------------------------------------------------------------------------
# Platform (Tablio super-admin) – not bound to any restaurant
# ---------------------------------------------------------------------------
async def require_superadmin(token: Annotated[str, Depends(oauth2_scheme)], db: AsyncSession = Depends(get_db)) -> User:
    payload = decode_token(token)
    if payload is None or payload.get("type") != "access" or not payload.get("sa"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform admins only")
    user = await db.get(User, payload.get("sub") or "")
    if user is None or not user.active or not user.is_superadmin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform admins only")
    return user
