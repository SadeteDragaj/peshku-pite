"""Owner-only restaurant settings: billing, branding, deletion request, Tablio support access.

Deleting a restaurant is never done by the API: the owner files a request (recorded in the
audit log) and the platform team handles it.
"""

import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.models.menu import MenuItem
from app.models.tenant import AuditLog, SupportSession
from app.services import events, media, opsettings, theme
from app.services.opsettings import OpsSettings, OpsSettingsUpdate
from app.services.support import SupportRead, support_emails, support_read

router = APIRouter()

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


class Billing(BaseModel):
    plan: str
    status: str
    trial_ends_at: datetime | None
    currency: str


class BrandingUpdate(BaseModel):
    """Fields left out are unchanged. Full theming (fonts, contrast checks, uploads) is Phase 6."""

    display_name: str | None = Field(default=None, max_length=160)
    logo_url: str | None = Field(default=None, max_length=500)
    cover_url: str | None = Field(default=None, max_length=500)
    accent: str | None = None
    # Heading font, from a fixed list (theme.FONTS); body text stays the platform font
    font: str | None = None
    colors: dict[str, str] | None = None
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

    @field_validator("accent")
    @classmethod
    def _accent(cls, v: str | None) -> str | None:
        # Button text is ink or white, whichever contrasts more; refused if neither reaches AA
        return None if v is None else theme.check_accent(v)

    @field_validator("font")
    @classmethod
    def _font(cls, v: str | None) -> str | None:
        if v is not None and v not in theme.FONTS:
            raise ValueError(f"font must be one of: {', '.join(theme.FONTS)}")
        return v

    @field_validator("colors")
    @classmethod
    def _colors(cls, v: dict[str, str] | None) -> dict[str, str] | None:
        if v is not None:
            if len(v) > 20 or any(not _HEX.match(c) or len(k) > 40 for k, c in v.items()):
                raise ValueError("colours must look like #1A2B3C")
        return v


class DeletionRequest(BaseModel):
    confirm_slug: str  # type the restaurant's slug to confirm


@router.get("/billing", response_model=Billing, summary="Plan and subscription status (owner)")
async def billing(actor: Principal = Depends(require(Perm.BILLING))):
    r = actor.restaurant
    return Billing(plan=r.plan, status=r.status, trial_ends_at=r.trial_ends_at, currency=r.currency)


@router.put("/branding", response_model=dict, summary="Logo, colours and name guests see (owner)")
async def update_branding(
    body: BrandingUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.BRANDING))
):
    restaurant = actor.restaurant
    changes = body.model_dump(exclude_unset=True)
    for key in ("logo_url", "cover_url"):
        if key in changes:
            try:
                changes[key] = media.check_image_url(changes[key] or "", restaurant.id)
            except ValueError as e:
                raise HTTPException(status_code=422, detail=f"{key}: {e}") from e
    restaurant.branding = {**(restaurant.branding or {}), **changes}
    db.add(AuditLog(user_id=actor.id, action="branding_updated", entity="restaurant", entity_id=restaurant.id))
    events.record(db, {"event": "branding_changed"})  # open tablets pick up the new look
    await events.commit_and_publish(db)
    return restaurant.branding


@router.get("/settings", response_model=OpsSettings, summary="Kitchen timers and stations (every staff screen)")
async def get_settings(actor: Principal = Depends(require(Perm.ORDERS_VIEW))):
    return opsettings.get(actor.restaurant)


@router.put("/settings", response_model=OpsSettings, summary="Change kitchen timers and stations (managers)")
async def update_settings(
    body: OpsSettingsUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.EDIT_MENU))
):
    restaurant = actor.restaurant
    current = opsettings.get(restaurant).model_dump()
    try:
        merged = OpsSettings(**{**current, **body.model_dump(exclude_unset=True, exclude_none=True)})
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e).splitlines()[-1].strip()) from e
    codes = {s.code for s in merged.stations}
    used = set((await db.execute(select(MenuItem.station).distinct())).scalars().all())
    if used - codes:
        raise HTTPException(
            status_code=400, detail=f"Station still used by menu items: {', '.join(sorted(used - codes))}"
        )
    restaurant.settings = {**(restaurant.settings or {}), **merged.model_dump()}
    db.add(AuditLog(user_id=actor.id, action="settings_updated", entity="restaurant", entity_id=restaurant.id))
    events.record(db, {"event": "settings_changed"})
    await events.commit_and_publish(db)
    return merged


@router.post(
    "/deletion-request",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Ask Tablio to delete this restaurant (owner). Nothing is deleted right away.",
)
async def request_deletion(
    body: DeletionRequest,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.DELETE_RESTAURANT)),
):
    restaurant = actor.restaurant
    if body.confirm_slug != restaurant.slug:
        raise HTTPException(status_code=400, detail="Type the restaurant's address name to confirm")
    now = datetime.now(timezone.utc)
    restaurant.settings = {**(restaurant.settings or {}), "deletion_requested_at": now.isoformat()}
    db.add(AuditLog(user_id=actor.id, action="deletion_requested", entity="restaurant", entity_id=restaurant.id))
    await db.commit()
    return {"status": "requested", "requested_at": now}


# --------------------------------------------------------------------------- support access
@router.get(
    "/support-sessions", response_model=list[SupportRead], summary="Tablio support access to this restaurant (owner)"
)
async def support_sessions(db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.BILLING))):
    rows = (
        (await db.execute(select(SupportSession).order_by(SupportSession.started_at.desc()).limit(20))).scalars().all()
    )
    emails = await support_emails(db, {s.admin_id for s in rows})
    return [support_read(s, emails) for s in rows]


@router.post(
    "/support-sessions/{session_id}/end",
    response_model=SupportRead,
    summary="End Tablio support access now (owner)",
)
async def end_support_session(
    session_id: str, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.BILLING))
):
    session = await db.get(SupportSession, session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Support session not found")
    if session.ended_at is None:
        session.ended_at, session.ended_by = datetime.now(timezone.utc), actor.id
        db.add(
            AuditLog(user_id=actor.id, action="support_access_ended", entity="support_session", entity_id=session.id)
        )
        await db.commit()
    return support_read(session, await support_emails(db, {session.admin_id}))
