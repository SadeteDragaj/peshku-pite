"""Invite someone to join the restaurant – including people who already have a Tablio login.

``POST /api/invites`` returns a link (no email is sent yet). Whoever opens it sees the
restaurant and role, and accepts by setting a password (new person) or entering their
existing password (someone who already works at another restaurant). Only the token's hash
is stored; links expire after 7 days and work once.
"""

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import _token_pair
from app.api.manager import valid_branch_ids
from app.core.config import settings
from app.core.deps import Principal, get_db, require, tenant_context_for
from app.core.permissions import Perm, check_manage_role
from app.core.security import hash_password, verify_password
from app.core.tenant import system_scope
from app.models.tenant import Invite, Membership, Restaurant, RestaurantStatus
from app.models.user import User
from app.schemas.auth import TokenResponse
from app.schemas.manager import StaffRole

router = APIRouter()

INVITE_TTL = timedelta(days=7)
_manage = require(Perm.STAFF_MANAGE)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _aware(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=timezone.utc) if dt is not None and dt.tzinfo is None else dt


class InviteCreate(BaseModel):
    email: EmailStr
    role: StaffRole = "waiter"
    branch_ids: list[str] = []


class InviteRead(BaseModel):
    id: str
    email: str
    role: str
    branch_ids: list[str]
    expires_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}


class InviteLink(InviteRead):
    url: str


class InvitePreview(BaseModel):
    restaurant_name: str
    restaurant_slug: str
    email: str
    role: str
    has_account: bool  # sign in with your existing password instead of choosing one


class InviteAccept(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(default="", max_length=120)


# ---------------------------------------------------------------------------
# Restaurant side
# ---------------------------------------------------------------------------
@router.post("/", response_model=InviteLink, status_code=status.HTTP_201_CREATED, summary="Invite someone (link)")
async def create_invite(body: InviteCreate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(_manage)):
    check_manage_role(actor.role, body.role)
    branch_ids = await valid_branch_ids(db, body.branch_ids, actor)
    email = body.email.lower()
    already = (
        await db.execute(
            select(Membership.id)
            .join(User, User.id == Membership.user_id)
            .where(User.email == email, Membership.active.is_(True))
        )
    ).scalar_one_or_none()
    if already:
        raise HTTPException(status_code=409, detail="Already works here")
    token = secrets.token_urlsafe(32)
    invite = Invite(
        email=email,
        role=body.role,
        branch_ids=branch_ids,
        token_hash=_hash(token),
        invited_by=actor.user.id if actor.user else None,
        expires_at=datetime.now(timezone.utc) + INVITE_TTL,
    )
    db.add(invite)
    await db.commit()
    await db.refresh(invite)
    return InviteLink(**InviteRead.model_validate(invite).model_dump(), url=f"{settings.PUBLIC_APP_URL}/invite/{token}")


@router.get("/", response_model=list[InviteRead], dependencies=[Depends(_manage)], summary="Open invites")
async def list_invites(db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc)
    rows = (
        (
            await db.execute(
                select(Invite)
                .where(Invite.accepted_at.is_(None), Invite.revoked_at.is_(None))
                .order_by(Invite.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [i for i in rows if _aware(i.expires_at) > now]


@router.delete("/{invite_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Withdraw an invite")
async def revoke_invite(invite_id: str, db: AsyncSession = Depends(get_db), actor: Principal = Depends(_manage)):
    invite = await db.get(Invite, invite_id)
    if invite is None:
        raise HTTPException(status_code=404, detail="Invite not found")
    check_manage_role(actor.role, invite.role)
    invite.revoked_at = invite.revoked_at or datetime.now(timezone.utc)
    await db.commit()


# ---------------------------------------------------------------------------
# The invited person (no login yet)
# ---------------------------------------------------------------------------
async def _open_invite(db: AsyncSession, token: str) -> tuple[Invite, Restaurant]:
    """The invite for *token*, with the request bound to its restaurant."""
    gone = HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This invite is invalid or has expired")
    # Deliberate bypass: the token is the only thing that names the restaurant
    with system_scope():
        invite = (await db.execute(select(Invite).where(Invite.token_hash == _hash(token)))).scalar_one_or_none()
    if invite is None:
        raise gone
    restaurant = await db.get(Restaurant, invite.restaurant_id)
    if restaurant is None or restaurant.status == RestaurantStatus.SUSPENDED:
        raise gone
    await tenant_context_for(db, restaurant)
    if invite.accepted_at or invite.revoked_at or _aware(invite.expires_at) <= datetime.now(timezone.utc):
        raise gone
    return invite, restaurant


@router.get("/token/{token}", response_model=InvitePreview, summary="What an invite link is for")
async def preview_invite(token: str, db: AsyncSession = Depends(get_db)):
    invite, restaurant = await _open_invite(db, token)
    has_account = (await db.execute(select(User.id).where(User.email == invite.email))).scalar_one_or_none()
    return InvitePreview(
        restaurant_name=restaurant.name,
        restaurant_slug=restaurant.slug,
        email=invite.email,
        role=invite.role,
        has_account=has_account is not None,
    )


@router.post("/token/{token}/accept", response_model=TokenResponse, summary="Join the restaurant and sign in")
async def accept_invite(token: str, body: InviteAccept, db: AsyncSession = Depends(get_db)):
    invite, restaurant = await _open_invite(db, token)
    user = (await db.execute(select(User).where(User.email == invite.email))).scalar_one_or_none()
    if user is not None:
        # Existing login (maybe at another restaurant): prove it's theirs, never change it
        if not user.active or not verify_password(body.password, user.hashed_password):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Wrong password for this account")
    else:
        if not body.full_name.strip():
            raise HTTPException(status_code=400, detail="Your name is required")
        user = User(
            id=str(uuid.uuid4()),
            email=invite.email,
            full_name=body.full_name.strip(),
            hashed_password=hash_password(body.password),
            role=invite.role,
        )
        db.add(user)

    # One use, even when the link is opened twice at once
    used = await db.execute(
        update(Invite)
        .where(Invite.id == invite.id, Invite.accepted_at.is_(None))
        .values(accepted_at=datetime.now(timezone.utc))
        .execution_options(synchronize_session=False)
    )
    if used.rowcount != 1:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This invite is invalid or has expired")

    membership = (await db.execute(select(Membership).where(Membership.user_id == user.id))).scalar_one_or_none()
    if membership is None:
        membership = Membership(user_id=user.id, user=user, role=invite.role, branch_ids=list(invite.branch_ids))
        db.add(membership)
    else:  # worked here before: re-activate with the invited role
        membership.role, membership.branch_ids, membership.active = invite.role, list(invite.branch_ids), True
    await db.commit()
    return _token_pair(user, membership, restaurant)
