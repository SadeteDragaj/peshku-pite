"""Tablio super-admin console: every restaurant (tenant) – add one with its first owner, change its
look (name, colours, font, logo, cover), language, currency, time zone and features, switch it on
or off. The restaurant's own menu, tables and staff are run by its owner and managers.

Platform tokens (claim ``sa``) only; they open no tenant. Adding a tenant goes through
``app.services.tenants`` – the same checks as ``python -m app.cli add-tenant``. Every change is
audited and reaches running servers at once (this process) or within TENANT_CACHE_SECONDS.
"""

import logging
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.deps import get_db, require_superadmin
from app.core.tenant import system_scope
from app.core.tenant_config import FEATURE_KEYS, read_settings
from app.core.tenant_resolver import cache
from app.models.menu import MenuItem
from app.models.order import Order
from app.models.table import Table
from app.models.tenant import AuditLog, Tenant
from app.models.user import User
from app.services import media, tenants, theme

router = APIRouter(dependencies=[Depends(require_superadmin)])
log = logging.getLogger("tablio.platform")


class PlatformTenant(BaseModel):
    id: str
    slug: str
    name: str
    subdomain: str | None
    is_active: bool
    created_at: datetime
    staff: int
    orders: int
    logo_url: str = ""
    accent_color: str = ""


class ActiveUpdate(BaseModel):
    is_active: bool


async def _rows(db: AsyncSession, only: str | None = None) -> list[PlatformTenant]:
    # Deliberate, read-only bypass: the console is the one place that sees every tenant
    with system_scope():
        query = select(Tenant).order_by(Tenant.created_at)
        if only:
            query = query.where(Tenant.id == only)
        tenants = (await db.execute(query)).scalars().all()
        staff = dict((await db.execute(select(User.tenant_id, func.count(User.id)).group_by(User.tenant_id))).all())
        orders = dict((await db.execute(select(Order.tenant_id, func.count(Order.id)).group_by(Order.tenant_id))).all())
    return [
        PlatformTenant(
            id=t.id,
            slug=t.slug,
            name=t.name,
            subdomain=t.subdomain,
            is_active=t.is_active,
            created_at=t.created_at,
            staff=staff.get(t.id, 0),
            orders=orders.get(t.id, 0),
            logo_url=t.logo_url,
            accent_color=t.accent_color,
        )
        for t in tenants
    ]


@router.get("/tenants", response_model=list[PlatformTenant], summary="Every tenant")
async def list_tenants(db: AsyncSession = Depends(get_db)):
    return await _rows(db)


@router.put("/tenants/{tenant_id}/active", response_model=PlatformTenant, summary="Switch a tenant on or off")
async def set_active(
    tenant_id: str, body: ActiveUpdate, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    with system_scope():
        tenant = await db.get(Tenant, tenant_id)
        if tenant is None:
            raise HTTPException(status_code=404, detail="Tenant not found")
        if tenant.is_active != body.is_active:
            tenant.is_active = body.is_active
            db.add(
                AuditLog(
                    tenant_id=tenant.id,
                    user_id=admin.id,
                    action="tenant_activated" if body.is_active else "tenant_deactivated",
                    entity="tenant",
                    entity_id=tenant.id,
                )
            )
            await db.commit()
            log.info("tenant switched", extra={"tenant": tenant.slug, "is_active": body.is_active})
    cache.invalidate(tenant)  # this process at once; others within TENANT_CACHE_SECONDS
    return (await _rows(db, tenant.id))[0]


# --------------------------------------------------------------------------- one restaurant
class Owner(BaseModel):
    email: str
    full_name: str


class TenantDetail(PlatformTenant):
    cover_image_url: str
    primary_color: str
    secondary_color: str
    font_family: str
    default_language: str
    currency: str
    time_zone: str
    features: dict[str, bool]
    venue: str
    style: dict
    owners: list[Owner]
    menu_items: int
    tables: int


class Options(BaseModel):
    fonts: dict[str, str]
    body_fonts: dict[str, str]
    label_fonts: dict[str, str]
    corners: list[str]
    heading_weights: list[str]
    features: list[str]
    languages: list[str]


class NewTenantBody(BaseModel):
    slug: str = Field(max_length=63)
    name: str = Field(max_length=160)
    owner_email: str = Field(max_length=254)
    owner_name: str = Field(default="", max_length=120)
    primary_color: str = "#3F4A3A"
    secondary_color: str = "#6B665D"
    accent_color: str = theme.DEFAULT_ACCENT
    font_family: str = theme.DEFAULT_FONT
    default_language: str = "sq"
    currency: str = "EUR"
    time_zone: str = "Europe/Tirane"
    features: dict[str, bool] = Field(default_factory=dict)
    venue: str = "restaurant"  # or "hotel"; can't be changed later


class Created(BaseModel):
    tenant: TenantDetail
    owner_email: str
    temporary_password: str  # shown once


class TenantUpdate(BaseModel):
    name: str | None = None
    primary_color: str | None = None
    secondary_color: str | None = None
    accent_color: str | None = None
    font_family: str | None = None
    default_language: str | None = None
    currency: str | None = None
    time_zone: str | None = None
    features: dict[str, bool] | None = None
    # Guest app style; only the keys given change (see app.core.tenant_config.GuestStyle)
    style: dict | None = None


def _invalid(e: tenants.TenantError) -> HTTPException:
    return HTTPException(status_code=422, detail=f"{e.field}: {e}")


async def _detail(db: AsyncSession, tenant_id: str) -> TenantDetail:
    row = await _rows(db, tenant_id)
    if not row:
        raise HTTPException(status_code=404, detail="Tenant not found")
    with system_scope():
        t = await db.get(Tenant, tenant_id)
        owners = (
            await db.execute(
                select(User).where(User.tenant_id == tenant_id, User.role == "owner", User.active.is_(True))
            )
        ).scalars()
        items = (await db.execute(select(func.count(MenuItem.id)).where(MenuItem.tenant_id == tenant_id))).scalar()
        tables = (await db.execute(select(func.count(Table.id)).where(Table.tenant_id == tenant_id))).scalar()
        owner_list = [Owner(email=u.email, full_name=u.full_name or "") for u in owners]
    return TenantDetail(
        **row[0].model_dump(),
        cover_image_url=t.cover_image_url,
        primary_color=t.primary_color,
        secondary_color=t.secondary_color,
        font_family=t.font_family,
        default_language=t.default_language,
        currency=t.currency,
        time_zone=t.time_zone,
        features=tenants.check_features(t.features or {}),
        venue=read_settings(t.settings).venue,
        style=read_settings(t.settings).style.model_dump(),
        owners=owner_list,
        menu_items=items or 0,
        tables=tables or 0,
    )


def _audit(db: AsyncSession, admin: User, tenant: Tenant, action: str, data: dict | None = None) -> None:
    db.add(
        AuditLog(
            tenant_id=tenant.id, user_id=admin.id, action=action, entity="tenant", entity_id=tenant.id, data=data or {}
        )
    )


@router.get("/options", response_model=Options, summary="Fonts, features and languages a tenant can have")
async def options():
    return Options(
        fonts={k: v[0] for k, v in theme.FONTS.items()},
        body_fonts=theme.BODY_FONTS,
        label_fonts=theme.LABEL_FONTS,
        corners=list(theme.CORNERS),
        heading_weights=list(theme.HEADING_WEIGHTS),
        features=list(FEATURE_KEYS),
        languages=list(tenants.LANGUAGES),
    )


@router.get("/tenants/{tenant_id}", response_model=TenantDetail, summary="One tenant with its look and owners")
async def get_tenant(tenant_id: str, db: AsyncSession = Depends(get_db)):
    return await _detail(db, tenant_id)


@router.post("/tenants", response_model=Created, status_code=status.HTTP_201_CREATED, summary="Add a restaurant")
async def create_tenant(
    body: NewTenantBody, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    try:
        made = await tenants.create(db, tenants.NewTenant(**body.model_dump()))
    except tenants.TenantError as e:
        raise _invalid(e) from e
    with system_scope():
        _audit(db, admin, made.tenant, "tenant_created", {"slug": made.tenant.slug, "owner": made.owner.email})
        await db.commit()
    log.info("tenant created", extra={"tenant": made.tenant.slug})
    cache.invalidate()
    return Created(
        tenant=await _detail(db, made.tenant.id), owner_email=made.owner.email, temporary_password=made.password
    )


@router.patch("/tenants/{tenant_id}", response_model=TenantDetail, summary="Change a tenant's look and settings")
async def update_tenant(
    tenant_id: str, body: TenantUpdate, db: AsyncSession = Depends(get_db), admin: User = Depends(require_superadmin)
):
    with system_scope():
        tenant = await db.get(Tenant, tenant_id)
        if tenant is None:
            raise HTTPException(status_code=404, detail="Tenant not found")
        try:
            changed = tenants.update(tenant, body.model_dump(exclude_none=True))
        except tenants.TenantError as e:
            raise _invalid(e) from e
        if changed:
            _audit(db, admin, tenant, "tenant_updated", {"fields": sorted(changed)})
            await db.commit()
    cache.invalidate(tenant)
    return await _detail(db, tenant_id)


@router.post("/tenants/{tenant_id}/images/{kind}", response_model=TenantDetail, summary="Upload the logo or cover")
async def upload_image(
    tenant_id: str,
    kind: Literal["logo", "cover"],
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_superadmin),
):
    with system_scope():
        tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    data = await file.read(settings.MEDIA_MAX_BYTES + 1)
    if len(data) > settings.MEDIA_MAX_BYTES:
        raise HTTPException(
            status_code=413, detail=f"Image is larger than {settings.MEDIA_MAX_BYTES // (1024 * 1024)} MB"
        )
    try:
        stored = await run_in_threadpool(media.store, tenant.id, kind, data)  # into this tenant's own folder
    except media.MediaError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    with system_scope():
        tenant = await db.get(Tenant, tenant_id)
        if kind == "logo":
            tenant.logo_url = stored.url
        else:
            tenant.cover_image_url = stored.url
        _audit(db, admin, tenant, f"tenant_{kind}_changed", {"url": stored.url})
        await db.commit()
    cache.invalidate(tenant)
    return await _detail(db, tenant_id)
