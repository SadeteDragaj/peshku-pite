"""Shared FastAPI dependencies: DB session, the caller, the guest's tenant, permissions.

The tenant itself is resolved before any of this runs (``app.core.tenant_resolver``: subdomain,
``X-Tenant`` header or the slug in the URL). Endpoints declare what they need with
``require(Perm.X)`` (``app.core.permissions``).

Staff tokens carry the tenant id (claim ``tid``) and slug (``ts``). A token for another tenant
than the one the request resolved to is refused (403); a request that names no tenant is bound
to the token's tenant. Guests are bound by the slug in the URL.

All tenant dependencies are ``async`` so the ContextVar they set is visible to the endpoint
(sync dependencies run in a thread with a copied context).
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import Perm, check
from app.core.security import Role, decode_token, token_tenant
from app.core.tenant import current_tenant, set_tenant, system_scope
from app.core.tenant_config import TenantConfig, config
from app.core.tenant_resolver import cache
from app.db.session import async_session
from app.models.tenant import Device, DeviceKind, Tenant
from app.models.user import User

LAST_SEEN_EVERY = timedelta(minutes=1)

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


# ---------------------------------------------------------------------------
# DB session
# ---------------------------------------------------------------------------
async def get_db() -> AsyncSession:  # type: ignore[misc]
    async with async_session() as session:
        yield session


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail=detail, headers={"WWW-Authenticate": "Bearer"}
    )


def _forbidden(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


async def bind_tenant(db: AsyncSession, tenant_id: str, slug: str | None = None) -> Tenant:
    """The tenant row for this request, bound as the request's tenant. Refuses inactive ones."""
    ref = current_tenant()
    if ref is not None and ref.tenant_id != tenant_id:
        raise _forbidden("Not a member of this restaurant")
    if ref is None:
        cached = await cache.by_id(tenant_id)
        if cached is None or (slug is not None and cached.slug != slug):
            raise _unauthorized("Restaurant not found")
        if not cached.is_active:
            raise _forbidden("tenant_inactive")
        set_tenant(cached.context())
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise _unauthorized("Restaurant not found")
    return tenant


# ---------------------------------------------------------------------------
# Who is calling: a staff member, or a paired kitchen tablet
# ---------------------------------------------------------------------------
@dataclass
class Principal:
    """The caller of a staff endpoint, in the tenant the request is bound to."""

    role: str
    tenant: Tenant
    user: User | None = None  # a person signed in with email + password
    device: Device | None = None  # a paired kitchen tablet (no person)

    @property
    def id(self) -> str:
        return self.user.id if self.user is not None else self.device.id  # type: ignore[union-attr]

    @property
    def config(self) -> TenantConfig:
        return config(self.tenant)


async def authenticate(
    token: Annotated[str, Depends(oauth2_scheme)],
    db: AsyncSession = Depends(get_db),
) -> Principal:
    """Validate the token, check it is for the request's tenant, and return the caller."""
    payload = decode_token(token)
    kind = payload.get("type") if payload else None
    if kind not in ("access", "device"):
        raise _unauthorized("Invalid or expired access token")
    tenant_id, slug = token_tenant(payload)
    if not tenant_id:
        raise _unauthorized("Token has no restaurant – sign in again")
    tenant = await bind_tenant(db, tenant_id, slug)

    if kind == "access":
        user = await db.get(User, payload.get("sub") or "")  # tenant-filtered: only this tenant's staff
        if user is None or not user.active:
            raise _unauthorized("User not found")
        now = datetime.now(timezone.utc)
        seen = user.last_seen_at
        if seen is not None and seen.tzinfo is None:  # SQLite hands back naive UTC
            seen = seen.replace(tzinfo=timezone.utc)
        if seen is None or now - seen > LAST_SEEN_EVERY:
            # "Staff on shift" on the manager board; written at most once a minute per person
            user.last_seen_at = now
            await db.commit()
        return Principal(role=user.role, tenant=tenant, user=user)

    device = await db.get(Device, payload.get("did") or "")
    if device is None or device.revoked_at is not None or device.kind != DeviceKind.KITCHEN:
        raise _unauthorized("This device was unpaired – pair it again")
    return Principal(role=Role.KITCHEN, tenant=tenant, device=device)


async def get_current_user(principal: Principal = Depends(authenticate)) -> User:
    """The signed-in *person* (not a paired device)."""
    if principal.user is None:
        raise _forbidden("Staff sign-in required")
    return principal.user


def require(*perms: Perm):
    """Dependency: the caller's role must have every permission in *perms*.

    Usage: ``@router.get(..., dependencies=[Depends(require(Perm.REPORTS))])`` or
    ``actor: Principal = Depends(require(Perm.STAFF_MANAGE))``.
    """

    async def _require(principal: Principal = Depends(authenticate)) -> Principal:
        for perm in perms:
            check(principal.role, perm)
        return principal

    _require.perms = perms  # type: ignore[attr-defined]  # read by the policy-coverage test
    return _require


def require_feature(name: str):
    """Dependency: the tenant has feature *name* switched on (``Tenant.features``), else 403
    ``feature_off``. Works for staff and guest routes (reads the request's tenant)."""

    async def _feature(request: Request, db: AsyncSession = Depends(get_db)) -> None:
        ref = current_tenant()
        if ref is None:
            raise _forbidden("feature_off")
        tenant = await db.get(Tenant, ref.tenant_id)
        if tenant is None or not getattr(config(tenant).features, name):
            raise _forbidden("feature_off")

    _feature.feature = name  # type: ignore[attr-defined]
    return _feature


def require_staff_feature(name: str):
    """Like ``require_feature`` for staff routes: the tenant comes from the caller's token, which
    route-level dependencies would otherwise check only after this one ran."""

    async def _feature(principal: Principal = Depends(authenticate)) -> Principal:
        if not getattr(principal.config.features, name):
            raise _forbidden("feature_off")
        return principal

    _feature.feature = name  # type: ignore[attr-defined]
    return _feature


# ---------------------------------------------------------------------------
# Guest (table tablet / QR) – the tenant named in the URL
# ---------------------------------------------------------------------------
async def guest_tenant(request: Request, db: AsyncSession = Depends(get_db)) -> Tenant:
    """The tenant of ``/api/guest/{slug}/…`` (pre-tenancy ``/api/guest/…``: the legacy tenant),
    already resolved and checked active by the middleware."""
    ref = current_tenant()
    if ref is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="tenant_not_found")
    tenant = await db.get(Tenant, ref.tenant_id)
    if tenant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="tenant_not_found")
    return tenant


# ---------------------------------------------------------------------------
# Platform (Tablio super-admin) – not bound to any tenant
# ---------------------------------------------------------------------------
async def require_superadmin(token: Annotated[str, Depends(oauth2_scheme)], db: AsyncSession = Depends(get_db)) -> User:
    payload = decode_token(token)
    if payload is None or payload.get("type") != "access" or not payload.get("sa"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform admins only")
    with system_scope():  # super-admins belong to no tenant
        user = await db.get(User, payload.get("sub") or "")
    if user is None or not user.active or not user.is_superadmin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform admins only")
    return user
