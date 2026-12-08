"""The tenant's own settings, edited from the admin by managers: kitchen timers, stations and
opening hours. They go to ``tenants.settings`` through ``app.core.tenant_config``.

The look (name, logo, colours, font) is not editable by a restaurant: Tablio sets it in the
database or with ``python -m app.cli`` – there is deliberately no endpoint for it."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.tenant_config import Station, TenantSettings, Texts, read_settings, write_settings
from app.models.menu import MenuItem
from app.models.tenant import AuditLog
from app.services import events

router = APIRouter()


class SettingsUpdate(BaseModel):
    kitchen_warn_min: int | None = None
    kitchen_late_min: int | None = None
    ticket_target_min: int | None = None
    stations: list[Station] | None = None
    # Opening hours shown to guests, in both languages
    hours: Texts | None = None


@router.get("/settings", response_model=TenantSettings, summary="Kitchen timers and stations (every staff screen)")
async def get_settings(actor: Principal = Depends(require(Perm.ORDERS_VIEW))):
    return actor.config.settings


@router.put(
    "/settings", response_model=TenantSettings, summary="Change kitchen timers, stations and opening hours (managers)"
)
async def update_settings(
    body: SettingsUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.EDIT_MENU))
):
    tenant = actor.tenant
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    current = read_settings(tenant.settings).model_dump()
    if "hours" in changes:
        current["guest"]["hours"] = changes.pop("hours")
    try:
        merged = TenantSettings(**{**current, **changes})
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e).splitlines()[-1].strip()) from e
    codes = {s.code for s in merged.stations}
    used = set((await db.execute(select(MenuItem.station).distinct())).scalars().all())
    if used - codes:
        raise HTTPException(
            status_code=400, detail=f"Station still used by menu items: {', '.join(sorted(used - codes))}"
        )
    write_settings(tenant, **merged.model_dump())
    db.add(AuditLog(user_id=actor.id, action="settings_updated", entity="tenant", entity_id=tenant.id))
    events.record(db, {"event": "settings_changed"})
    await events.commit_and_publish(db)
    return merged


class PauseOrdering(BaseModel):
    paused: bool


class OrderingState(BaseModel):
    ordering_paused: bool


@router.put(
    "/ordering-paused",
    response_model=OrderingState,
    summary="Pause / resume guest ordering for the whole restaurant (managers)",
)
async def pause_ordering(
    body: PauseOrdering, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.PAUSE_ORDERING))
):
    write_settings(actor.tenant, ordering_paused=body.paused)
    events.record(db, {"event": "ordering_paused", "paused": body.paused})
    await events.commit_and_publish(db)
    return OrderingState(ordering_paused=body.paused)
