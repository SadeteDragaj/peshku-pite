"""Tablio super-admin: list tenants and switch them on or off. Nothing else.

Platform tokens (claim ``sa``) only; they open no tenant. Tenants are added with
``python -m app.cli add-tenant`` (or plain SQL – see the README), not from here.
"""

import logging
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_db, require_superadmin
from app.core.tenant import system_scope
from app.core.tenant_resolver import cache
from app.models.order import Order
from app.models.tenant import AuditLog, Tenant
from app.models.user import User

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


class ActiveUpdate(BaseModel):
    is_active: bool


async def _rows(db: AsyncSession, only: str | None = None) -> list[PlatformTenant]:
    # Deliberate, read-only bypass: the console is the one place that sees every tenant
    with system_scope():
        query = select(Tenant).order_by(Tenant.created_at)
        if only:
            query = query.where(Tenant.id == only)
        tenants = (await db.execute(query)).scalars().all()
        staff = dict(
            (await db.execute(select(User.tenant_id, func.count(User.id)).group_by(User.tenant_id))).all()
        )
        orders = dict(
            (await db.execute(select(Order.tenant_id, func.count(Order.id)).group_by(Order.tenant_id))).all()
        )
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
