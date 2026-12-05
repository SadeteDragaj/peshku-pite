"""Device pairing for kitchen displays and table tablets.

A manager adds a device and gets a one-time pairing code (valid 10 minutes). On the tablet
they open ``/{slug}/pair`` and type the code:

* kitchen display → a long-lived device token (``type: device``) that never logs out
  mid-shift; revoking the device makes it stop working at once.
* table tablet → the table's device key (the same key the printed links carry); revoking
  rotates the key.

Only a hash of the code is stored, and a code works once.
"""

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.tables import _setup
from app.core.deps import Principal, get_db, require, tenant_context_for
from app.core.permissions import Perm
from app.core.security import Role, create_device_token
from app.models.table import Table, new_device_key
from app.models.tenant import Branch, Device, DeviceKind, Restaurant, RestaurantStatus

router = APIRouter()

PAIRING_TTL = timedelta(minutes=10)
# No 0/O, 1/I: codes are read off one screen and typed on another
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_manage = require(Perm.MANAGE_TABLES)


def _new_code() -> str:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(8))
    return f"{raw[:4]}-{raw[4:]}"


def _hash_code(code: str) -> str:
    normalized = code.upper().replace("-", "").replace(" ", "")
    return hashlib.sha256(normalized.encode()).hexdigest()


def _aware(dt: datetime | None) -> datetime | None:
    # SQLite (tests) hands back naive UTC
    return dt.replace(tzinfo=timezone.utc) if dt is not None and dt.tzinfo is None else dt


class DeviceCreate(BaseModel):
    kind: DeviceKind
    name: str = Field(default="", max_length=80)
    table_id: str | None = None  # required for a table tablet
    branch_id: str | None = None  # kitchen display: which branch's orders it shows

    @model_validator(mode="after")
    def _table_needs_table(self):
        if self.kind == DeviceKind.TABLE and not self.table_id:
            raise ValueError("A table tablet needs table_id")
        return self


class DeviceRead(BaseModel):
    id: str
    kind: str
    name: str
    branch_id: str
    table_id: str | None
    paired_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


class PairingCode(BaseModel):
    device: DeviceRead
    code: str
    expires_at: datetime


class PairRequest(BaseModel):
    restaurant: str  # slug
    code: str = Field(min_length=4, max_length=20)


class PairResult(BaseModel):
    kind: str
    restaurant_slug: str
    # kitchen display
    device_token: str | None = None
    # table tablet
    table_number: int | None = None
    device_key: str | None = None
    tablet_path: str | None = None


def _issue_code(device: Device) -> tuple[str, datetime]:
    code = _new_code()
    device.pairing_code_hash = _hash_code(code)
    device.pairing_expires_at = datetime.now(timezone.utc) + PAIRING_TTL
    return code, device.pairing_expires_at


@router.get("/", response_model=list[DeviceRead], dependencies=[Depends(_manage)], summary="Paired and pending devices")
async def list_devices(db: AsyncSession = Depends(get_db)):
    return (await db.execute(select(Device).order_by(Device.created_at))).scalars().all()


@router.post(
    "/",
    response_model=PairingCode,
    status_code=status.HTTP_201_CREATED,
    summary="Add a kitchen display or table tablet and get its pairing code",
)
async def create_device(body: DeviceCreate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(_manage)):
    branch_id = body.branch_id
    if body.kind == DeviceKind.TABLE:
        table = await db.get(Table, body.table_id)
        if table is None:
            raise HTTPException(status_code=404, detail="Table not found")
        branch_id = table.branch_id
    elif branch_id is not None and await db.get(Branch, branch_id) is None:
        raise HTTPException(status_code=404, detail="Branch not found")
    device = Device(
        kind=body.kind,
        name=body.name.strip(),
        table_id=body.table_id if body.kind == DeviceKind.TABLE else None,
        branch_id=branch_id,
        created_by=actor.user.id if actor.user else None,
    )
    code, expires = _issue_code(device)
    db.add(device)
    await db.commit()
    await db.refresh(device)
    return PairingCode(device=DeviceRead.model_validate(device), code=code, expires_at=expires)


@router.post(
    "/{device_id}/code",
    response_model=PairingCode,
    dependencies=[Depends(_manage)],
    summary="New pairing code for a device (e.g. a tablet that was reset)",
)
async def new_code(device_id: str, db: AsyncSession = Depends(get_db)):
    device = await db.get(Device, device_id)
    if device is None or device.revoked_at is not None:
        raise HTTPException(status_code=404, detail="Device not found")
    code, expires = _issue_code(device)
    await db.commit()
    return PairingCode(device=DeviceRead.model_validate(device), code=code, expires_at=expires)


@router.delete(
    "/{device_id}",
    response_model=DeviceRead,
    dependencies=[Depends(_manage)],
    summary="Unpair a device: a kitchen display is signed out, a table tablet's key is rotated",
)
async def revoke_device(device_id: str, db: AsyncSession = Depends(get_db)):
    device = await db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    if device.revoked_at is None:
        device.revoked_at = datetime.now(timezone.utc)
        device.pairing_code_hash = None
        if device.kind == DeviceKind.TABLE and device.table_id:
            table = await db.get(Table, device.table_id)
            if table is not None:
                table.device_key = new_device_key()
        await db.commit()
        await db.refresh(device)
    return device


@router.post("/pair", response_model=PairResult, summary="On the tablet: exchange a pairing code (no login)")
async def pair(body: PairRequest, db: AsyncSession = Depends(get_db)):
    invalid = HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired code")
    restaurant = (await db.execute(select(Restaurant).where(Restaurant.slug == body.restaurant))).scalar_one_or_none()
    if restaurant is None or restaurant.status == RestaurantStatus.SUSPENDED:
        raise invalid
    await tenant_context_for(db, restaurant)
    code_hash = _hash_code(body.code)
    device = (await db.execute(select(Device).where(Device.pairing_code_hash == code_hash))).scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if device is None or device.revoked_at is not None or (_aware(device.pairing_expires_at) or now) <= now:
        raise invalid
    # One use, even when two tablets send the same code at once
    used = await db.execute(
        update(Device)
        .where(Device.id == device.id, Device.pairing_code_hash == code_hash)
        .values(pairing_code_hash=None, pairing_expires_at=None, paired_at=now)
        .execution_options(synchronize_session=False)
    )
    if used.rowcount != 1:
        raise invalid
    result = PairResult(kind=device.kind, restaurant_slug=restaurant.slug)
    if device.kind == DeviceKind.KITCHEN:
        result.device_token = create_device_token(
            {
                "did": device.id,
                "rid": restaurant.id,
                "rs": restaurant.slug,
                "role": Role.KITCHEN,
                "bids": [device.branch_id],
            }
        )
    else:
        table = await db.get(Table, device.table_id)
        if table is None:
            raise invalid
        setup = _setup(table)
        result.table_number, result.device_key, result.tablet_path = setup.number, setup.device_key, setup.tablet_path
    await db.commit()
    return result
