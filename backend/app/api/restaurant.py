"""Owner-only restaurant settings: billing, branding, deletion request.

Deleting a restaurant is never done by the API: the owner files a request (recorded in the
audit log) and the platform team handles it.
"""

import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.models.tenant import AuditLog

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
    colors: dict[str, str] | None = None
    instagram: str | None = Field(default=None, max_length=80)

    @field_validator("accent")
    @classmethod
    def _accent(cls, v: str | None) -> str | None:
        if v is not None and not _HEX.match(v):
            raise ValueError("colour must look like #1A2B3C")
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
    restaurant.branding = {**(restaurant.branding or {}), **body.model_dump(exclude_unset=True)}
    db.add(AuditLog(user_id=actor.id, action="branding_updated", entity="restaurant", entity_id=restaurant.id))
    await db.commit()
    return restaurant.branding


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
