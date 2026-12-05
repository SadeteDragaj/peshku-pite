"""Image uploads for the restaurant's own branding and menu.

POST /api/media/{kind} (multipart field ``file``): kind ``logo`` / ``cover`` need the branding
permission (owners), ``item`` (dish photos) the menu permission. Files land under the caller's
restaurant prefix – there is no way to write into another restaurant's folder.
"""

from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.core.config import settings
from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm, check
from app.models.tenant import AuditLog
from app.services import media

router = APIRouter()

Kind = Literal["logo", "cover", "item"]


class Uploaded(BaseModel):
    url: str
    small_url: str | None = None
    width: int
    height: int
    bytes: int


@router.post("/{kind}", response_model=Uploaded, status_code=status.HTTP_201_CREATED, summary="Upload an image")
async def upload(
    kind: Kind,
    file: UploadFile = File(...),
    db=Depends(get_db),
    actor: Principal = Depends(require(Perm.ORDERS_VIEW)),
):
    check(actor.role, Perm.BRANDING if kind in ("logo", "cover") else Perm.EDIT_MENU)
    data = await file.read(settings.MEDIA_MAX_BYTES + 1)
    if len(data) > settings.MEDIA_MAX_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Image is larger than {settings.MEDIA_MAX_BYTES // (1024 * 1024)} MB",
        )
    try:
        stored = await run_in_threadpool(media.store, actor.restaurant.id, kind, data)
    except media.MediaError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    db.add(
        AuditLog(
            user_id=actor.id, action="media_uploaded", entity=kind, data={"url": stored.url, "bytes": stored.bytes}
        )
    )
    await db.commit()
    return Uploaded(**stored.__dict__)
