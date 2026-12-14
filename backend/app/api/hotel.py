"""Hotel reception: who is in which room (tenants with ``settings.venue = "hotel"`` only).

Rooms are the tenant's tables: add, number, zone (floor) and print their QR codes with
``/api/tables``. Check-out is ``POST /api/waiter/tables/{id}/close``: it settles the room's bill,
ends the stay and signs the guest's phones out.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.waiter import reset_table
from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.tenant_config import is_hotel
from app.models.table import Table
from app.models.tenant import AuditLog, Zone
from app.services import events, stays
from app.services import floor as floor_svc

router = APIRouter()


async def _reception(actor: Principal = Depends(require(Perm.STAYS))) -> Principal:
    if not is_hotel(actor.tenant):
        raise HTTPException(status_code=403, detail="not_a_hotel")
    return actor


def _last_name(value: str) -> str:
    value = " ".join(value.split())
    if not stays.name_keys(value):
        raise ValueError("the last name needs at least one letter")
    return value


def _in_future(value: datetime) -> datetime:
    if value <= datetime.now(timezone.utc):
        raise ValueError("check-out must be in the future")
    return value.astimezone(timezone.utc)


class CheckIn(BaseModel):
    last_name: str = Field(min_length=1, max_length=80)
    checkout_at: AwareDatetime

    _name = field_validator("last_name")(_last_name)
    _checkout = field_validator("checkout_at")(_in_future)


class StayUpdate(BaseModel):
    """Correct a misspelt name, extend or shorten the stay. The guest's phone stays signed in."""

    last_name: str = Field(default="", max_length=80)
    checkout_at: AwareDatetime | None = None

    _name = field_validator("last_name")(_last_name)
    _checkout = field_validator("checkout_at")(lambda v: None if v is None else _in_future(v))


class Room(BaseModel):
    id: str
    number: int
    zone_id: str | None = None
    zone_name: str = ""  # the floor
    guest_last_name: str | None = None  # None = vacant
    checkout_at: datetime | None = None
    overdue: bool = False  # check-out time passed: the guest can't order; settle the bill
    total: float = 0.0  # charged to the room so far


async def _rooms(db: AsyncSession, room_id: str | None = None) -> list[Room]:
    query = select(Table).order_by(Table.number)
    if room_id:
        query = query.where(Table.id == room_id)
    rooms = list((await db.execute(query)).scalars().all())
    zones = {z.id: z.name for z in (await db.execute(select(Zone))).scalars()}
    orders = await floor_svc.session_orders(db, rooms)
    return [
        Room(
            id=r.id,
            number=r.number,
            zone_id=r.zone_id,
            zone_name=zones.get(r.zone_id or "", ""),
            guest_last_name=r.guest_last_name,
            checkout_at=floor_svc.aware(r.checkout_at),
            overdue=bool(r.guest_last_name) and not stays.is_active(r),
            total=floor_svc.tab_total(orders.get(r.id, [])),
        )
        for r in rooms
    ]


async def _room(db: AsyncSession, room_id: str) -> Table:
    """The room, locked until this request commits: two receptionists can't check in at once."""
    room = (await db.execute(select(Table).where(Table.id == room_id).with_for_update())).scalar_one_or_none()
    if room is None:
        raise HTTPException(status_code=404, detail="Room not found")
    return room


def _audit(db: AsyncSession, actor: Principal, action: str, room: Table) -> None:
    # No guest name: the log is kept long after the stay
    db.add(AuditLog(user_id=actor.id, action=action, entity="room", entity_id=room.id, data={"number": room.number}))


@router.get("/rooms", response_model=list[Room], summary="Every room and who is staying in it")
async def list_rooms(db: AsyncSession = Depends(get_db), _: Principal = Depends(_reception)):
    return await _rooms(db)


@router.post("/rooms/{room_id}/check-in", response_model=Room, summary="A guest arrives: last name and check-out time")
async def check_in(
    room_id: str, body: CheckIn, db: AsyncSession = Depends(get_db), actor: Principal = Depends(_reception)
):
    room = await _room(db, room_id)
    if room.guest_last_name:
        raise HTTPException(status_code=409, detail="room_occupied")
    if (await floor_svc.session_orders(db, [room])).get(room.id):
        raise HTTPException(status_code=409, detail="room_has_open_bill")
    await reset_table(db, room)
    stays.start(room, body.last_name, body.checkout_at)
    _audit(db, actor, "check_in", room)
    await events.commit_and_publish(db)
    return (await _rooms(db, room.id))[0]


@router.patch("/rooms/{room_id}/stay", response_model=Room, summary="Correct the name or change the check-out time")
async def update_stay(
    room_id: str, body: StayUpdate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(_reception)
):
    room = await _room(db, room_id)
    if not room.guest_last_name:
        raise HTTPException(status_code=409, detail="room_vacant")
    if "last_name" in body.model_fields_set:
        room.guest_last_name = body.last_name
        stays.note_success(room)  # the guest was locked out by our typo
    if body.checkout_at is not None:
        room.checkout_at = body.checkout_at
    _audit(db, actor, "stay_updated", room)
    await db.commit()
    return (await _rooms(db, room.id))[0]
