"""Shared FastAPI dependencies: DB session, current staff member (+ tenant), guest tenant, roles.

Staff requests are bound to the restaurant in their JWT (claim ``rid``). If the request
also names a restaurant – ``X-Restaurant`` header or a ``{slug}`` path segment – it must
match the token, otherwise 403. Guest requests are bound by the slug in the URL.

All tenant dependencies are ``async`` so the ContextVar they set is visible to the endpoint
(sync dependencies run in a thread with a copied context).
"""

from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import Role, decode_token
from app.core.tenant import TenantContext, set_tenant
from app.db.session import async_session
from app.models.tenant import Branch, Membership, Restaurant, RestaurantStatus
from app.models.user import User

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
    db: AsyncSession, restaurant: Restaurant, branch_ids: tuple[str, ...] = ()
) -> TenantContext:
    """Build the context for *restaurant*. Branch is the only one, or the first allowed."""
    ctx = TenantContext(restaurant_id=restaurant.id, slug=restaurant.slug, timezone=restaurant.timezone)
    set_tenant(ctx)  # Branch is tenant-scoped: bind first, then look it up
    query = select(Branch.id).where(Branch.active.is_(True)).order_by(Branch.created_at)
    if branch_ids:
        query = query.where(Branch.id.in_(branch_ids))
    default_branch = (await db.execute(query.limit(1))).scalar_one_or_none()
    ctx = TenantContext(
        restaurant_id=restaurant.id,
        slug=restaurant.slug,
        timezone=restaurant.timezone,
        default_branch_id=default_branch,
        branch_ids=branch_ids,
    )
    set_tenant(ctx)
    return ctx


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail=detail, headers={"WWW-Authenticate": "Bearer"}
    )


# ---------------------------------------------------------------------------
# Current staff member – binds the request to their restaurant
# ---------------------------------------------------------------------------
async def get_current_user(
    request: Request,
    token: Annotated[str, Depends(oauth2_scheme)],
    db: AsyncSession = Depends(get_db),
    x_restaurant: str | None = Header(default=None, alias="X-Restaurant"),
) -> User:
    """Validate the access token, bind the request to its restaurant and return the ``User``.

    ``user.membership`` holds the caller's Membership in that restaurant.
    """
    payload = decode_token(token)
    if payload is None or payload.get("type") != "access":
        raise _unauthorized("Invalid or expired access token")
    user_id, restaurant_id = payload.get("sub"), payload.get("rid")
    if not user_id or not restaurant_id:
        raise _unauthorized("Token has no restaurant – sign in again")

    # The route and the token must name the same restaurant
    claimed_slug = payload.get("rs")
    route_slug = request.path_params.get("slug")
    for named in (x_restaurant, route_slug):
        if named and named != claimed_slug:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a member of this restaurant")

    user = await db.get(User, user_id)
    restaurant = await db.get(Restaurant, restaurant_id)
    if user is None or not user.active or restaurant is None or restaurant.slug != claimed_slug:
        raise _unauthorized("User not found")

    await tenant_context_for(db, restaurant)
    membership = (
        await db.execute(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True)))
    ).scalar_one_or_none()
    if membership is None:
        raise _unauthorized("No longer a member of this restaurant")
    if membership.branch_ids:
        await tenant_context_for(db, restaurant, tuple(membership.branch_ids))
    user.membership = membership
    return user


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
# Role-based access
# ---------------------------------------------------------------------------
def tenant_role(user: User) -> str | None:
    return user.membership.role if user.membership is not None else None


class RoleChecker:
    """Dependency that ensures the caller's role *in this restaurant* is one of the allowed roles.

    Usage::

        @router.get("/admin", dependencies=[Depends(RoleChecker([Role.ADMIN]))])
    """

    def __init__(self, allowed_roles: list[Role | str]):
        self.allowed_roles = [str(r) for r in allowed_roles]

    async def __call__(self, user: Annotated[User, Depends(get_current_user)]) -> User:
        if tenant_role(user) not in self.allowed_roles:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
        return user
