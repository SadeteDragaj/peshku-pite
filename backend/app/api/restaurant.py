"""The tenant's own settings, edited from the admin: branding (owner) and how the kitchen works
(managers). Both write the ``tenants`` row – branding to its columns, the rest to ``settings``
through ``app.core.tenant_config``. Open screens reload the look at once."""

import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.tenant import TenantConfigOut, tenant_config
from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.tenant_config import Station, TenantSettings, read_settings, write_settings
from app.core.tenant_resolver import cache
from app.models.menu import MenuItem
from app.models.tenant import AuditLog
from app.services import events, media, theme

router = APIRouter()

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


class BrandingUpdate(BaseModel):
    """Fields left out are unchanged."""

    model_config = {"extra": "forbid"}  # a misspelt field is an error, not a silent no-op

    name: str | None = Field(default=None, min_length=1, max_length=160)
    logo_url: str | None = Field(default=None, max_length=500)
    favicon_url: str | None = Field(default=None, max_length=500)
    cover_image_url: str | None = Field(default=None, max_length=500)
    primary_color: str | None = None
    secondary_color: str | None = None
    accent_color: str | None = None
    # Heading font, from a fixed list (theme.FONTS); body text stays the platform font
    font_family: str | None = None
    palette: dict[str, str] | None = None
    instagram: str | None = Field(default=None, max_length=80)
    tagline: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=200)
    # Texts in both languages: {"sq": "...", "en": "..."}
    intro: dict[str, str] | None = None
    about: dict[str, str] | None = None
    hours: dict[str, str] | None = None
    highlights: dict[str, str] | None = None

    @field_validator("intro", "about", "hours", "highlights")
    @classmethod
    def _localized(cls, v: dict[str, str] | None) -> dict[str, str] | None:
        if v is not None and (set(v) - {"sq", "en"} or any(len(t) > 600 for t in v.values())):
            raise ValueError("texts are {'sq': …, 'en': …}, up to 600 characters each")
        return v

    @field_validator("accent_color")
    @classmethod
    def _accent(cls, v: str | None) -> str | None:
        # Button text is ink or white, whichever contrasts more; refused if neither reaches AA
        return None if v is None else theme.check_accent(v)

    @field_validator("primary_color", "secondary_color")
    @classmethod
    def _color(cls, v: str | None) -> str | None:
        if v is not None and not _HEX.match(v):
            raise ValueError("colour must look like #1A2B3C")
        return None if v is None else v.upper()

    @field_validator("font_family")
    @classmethod
    def _font(cls, v: str | None) -> str | None:
        if v is not None and v not in theme.FONTS:
            raise ValueError(f"font must be one of: {', '.join(theme.FONTS)}")
        return v

    @field_validator("palette")
    @classmethod
    def _colors(cls, v: dict[str, str] | None) -> dict[str, str] | None:
        if v is not None:
            if len(v) > 20 or any(not _HEX.match(c) or len(k) > 40 for k, c in v.items()):
                raise ValueError("colours must look like #1A2B3C")
        return v


COLUMNS = (
    "name",
    "logo_url",
    "favicon_url",
    "cover_image_url",
    "primary_color",
    "secondary_color",
    "accent_color",
    "font_family",
)
GUEST_TEXTS = ("tagline", "address", "instagram", "intro", "about", "hours", "highlights")


@router.put("/branding", response_model=TenantConfigOut, summary="Name, logo, colours, font and guest texts (owner)")
async def update_branding(
    body: BrandingUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.BRANDING))
):
    tenant = actor.tenant
    changes = body.model_dump(exclude_unset=True)
    for key in ("logo_url", "favicon_url", "cover_image_url"):
        if key in changes:
            try:
                changes[key] = media.check_image_url(changes[key] or "", tenant.id)
            except ValueError as e:
                raise HTTPException(status_code=422, detail=f"{key}: {e}") from e
    for key in COLUMNS:
        if changes.get(key) is not None:
            setattr(tenant, key, changes[key])
    guest = read_settings(tenant.settings).guest.model_dump()
    guest.update({k: changes[k] for k in GUEST_TEXTS if k in changes and changes[k] is not None})
    extra = {"palette": changes["palette"]} if changes.get("palette") is not None else {}
    write_settings(tenant, guest=guest, **extra)
    db.add(AuditLog(user_id=actor.id, action="branding_updated", entity="tenant", entity_id=tenant.id))
    events.record(db, {"event": "branding_changed"})  # open tablets pick up the new look
    await events.commit_and_publish(db)
    cache.invalidate(tenant)
    return tenant_config(tenant)


class SettingsUpdate(BaseModel):
    kitchen_warn_min: int | None = None
    kitchen_late_min: int | None = None
    ticket_target_min: int | None = None
    stations: list[Station] | None = None


@router.get("/settings", response_model=TenantSettings, summary="Kitchen timers and stations (every staff screen)")
async def get_settings(actor: Principal = Depends(require(Perm.ORDERS_VIEW))):
    return actor.config.settings


@router.put("/settings", response_model=TenantSettings, summary="Change kitchen timers and stations (managers)")
async def update_settings(
    body: SettingsUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.EDIT_MENU))
):
    tenant = actor.tenant
    try:
        merged = TenantSettings(
            **{**read_settings(tenant.settings).model_dump(), **body.model_dump(exclude_unset=True, exclude_none=True)}
        )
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
