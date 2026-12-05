"""Branches of the restaurant: list (branch switcher), add (owner), pause guest ordering.

Which branches a member sees is decided centrally (``TenantContext.allowed_branch_ids``):
owners see every branch, a manager limited to some branches sees only those.
"""

import re

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.ws import manager as ws_manager
from app.core.deps import get_db, require
from app.core.permissions import Perm
from app.models.tenant import Branch
from app.schemas.manager import PauseRequest

router = APIRouter()

_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class BranchRead(BaseModel):
    id: str
    name: str
    slug: str
    address: str
    active: bool
    ordering_paused: bool

    model_config = {"from_attributes": True}


class BranchCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    slug: str = Field(min_length=1, max_length=63)
    address: str = Field(default="", max_length=300)

    @field_validator("slug")
    @classmethod
    def _slug(cls, v: str) -> str:
        if not _SLUG.match(v):
            raise ValueError("lowercase letters, digits and dashes only")
        return v


@router.get(
    "/",
    response_model=list[BranchRead],
    dependencies=[Depends(require(Perm.VIEW_BRANCHES))],
    summary="Branches you can switch to (owners: all, managers: their own)",
)
async def list_branches(db: AsyncSession = Depends(get_db)):
    return (await db.execute(select(Branch).order_by(Branch.created_at))).scalars().all()


@router.post(
    "/",
    response_model=BranchRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require(Perm.MANAGE_BRANCHES))],
    summary="Add a branch (owner)",
)
async def create_branch(body: BranchCreate, db: AsyncSession = Depends(get_db)):
    if (await db.execute(select(Branch.id).where(Branch.slug == body.slug))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="A branch with this slug already exists")
    branch = Branch(name=body.name.strip(), slug=body.slug, address=body.address.strip())
    db.add(branch)
    await db.commit()
    await db.refresh(branch)
    return branch


@router.put(
    "/{branch_id}/pause",
    response_model=BranchRead,
    dependencies=[Depends(require(Perm.PAUSE_ORDERING))],
    summary="Pause / resume guest ordering for a whole branch",
)
async def pause_branch(branch_id: str, body: PauseRequest, db: AsyncSession = Depends(get_db)):
    branch = await db.get(Branch, branch_id)
    if branch is None:
        raise HTTPException(status_code=404, detail="Branch not found")
    branch.ordering_paused = body.paused
    await db.commit()
    await db.refresh(branch)
    await ws_manager.broadcast({"event": "ordering_paused", "branch_id": branch.id, "paused": branch.ordering_paused})
    return branch
