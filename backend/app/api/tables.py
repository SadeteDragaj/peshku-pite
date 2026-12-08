"""Table management endpoints."""

import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.tenant import require_tenant
from app.models.order import Order
from app.models.table import Table, new_device_key
from app.models.tenant import Device, Zone
from app.services import events

router = APIRouter()

_admin_only = [Depends(require(Perm.MANAGE_TABLES))]
_staff = [Depends(require(Perm.ORDERS_VIEW))]


class TableRead(BaseModel):
    id: str
    number: int
    seats: int
    occupied: bool
    assigned_waiter_id: str | None = None
    ordering_paused: bool = False
    zone_id: str | None = None

    model_config = {"from_attributes": True}


class TableUpdate(BaseModel):
    number: int | None = Field(default=None, ge=1, le=9999)
    seats: int | None = Field(default=None, ge=1, le=50)
    zone_id: str | None = None  # "" = no zone


class ZoneRead(BaseModel):
    id: str
    name: str
    sort_order: int

    model_config = {"from_attributes": True}


class ZoneCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    sort_order: int = 0


class ZoneUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    sort_order: int | None = None


class TabletSetup(BaseModel):
    number: int
    device_key: str
    tablet_path: str  # open this on the table's tablet once; the key is then remembered


def _setup(table: Table) -> TabletSetup:
    return TabletSetup(
        number=table.number,
        device_key=table.device_key,
        tablet_path=f"/{require_tenant().slug}/t/{table.number}?key={table.device_key}",
    )


@router.get("/", response_model=list[TableRead], dependencies=_staff)
async def list_tables(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Table).order_by(Table.number))
    return result.scalars().all()


@router.post("/", response_model=TableRead, dependencies=_admin_only)
async def create_table(
    number: int = Query(ge=1, le=9999),
    seats: int = Query(default=4, ge=1, le=50),
    zone_id: str | None = None,
    db: AsyncSession = Depends(get_db),
):
    if (await db.execute(select(Table.id).where(Table.number == number))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"Table {number} already exists")
    if zone_id:
        await _zone(db, zone_id)
    table = Table(number=number, seats=seats, zone_id=zone_id or None)
    db.add(table)
    await db.commit()
    await db.refresh(table)
    return table


class TablesBulk(BaseModel):
    from_number: int = Field(default=1, ge=1, le=9999)
    count: int = Field(ge=1, le=200)
    seats: int = Field(default=4, ge=1, le=50)
    zone_id: str | None = None


@router.post(
    "/bulk",
    response_model=list[TableRead],
    status_code=status.HTTP_201_CREATED,
    dependencies=_admin_only,
    summary="Add several numbered tables at once (onboarding)",
)
async def create_tables(body: TablesBulk, db: AsyncSession = Depends(get_db)):
    """Tables ``from_number`` … ``from_number + count - 1``, all or none."""
    numbers = range(body.from_number, body.from_number + body.count)
    if numbers[-1] > 9999:
        raise HTTPException(status_code=422, detail="Table numbers go up to 9999")
    taken = (await db.execute(select(Table.number).where(Table.number.in_(numbers)))).scalars().all()
    if taken:
        raise HTTPException(status_code=409, detail=f"Tables already exist: {', '.join(map(str, sorted(taken)))}")
    if body.zone_id:
        await _zone(db, body.zone_id)
    tables = [Table(number=n, seats=body.seats, zone_id=body.zone_id or None) for n in numbers]
    db.add_all(tables)
    await db.commit()
    for t in tables:
        await db.refresh(t)
    return tables


@router.get("/tablets", response_model=list[TabletSetup], dependencies=_admin_only, summary="Tablet setup links")
async def tablet_links(db: AsyncSession = Depends(get_db)):
    tables = (await db.execute(select(Table).order_by(Table.number))).scalars().all()
    return [_setup(t) for t in tables]


@router.post(
    "/{table_id}/rotate-key",
    response_model=TabletSetup,
    dependencies=_admin_only,
    summary="Issue a new tablet key (the old tablet stops working)",
)
async def rotate_key(table_id: str, db: AsyncSession = Depends(get_db)):
    table = await db.get(Table, table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")
    table.device_key = new_device_key()
    await db.commit()
    return _setup(table)


# ===================================================================
# Phase 5 – tables & zones on the owner's "Tables & QR" page
# ===================================================================
async def _zone(db: AsyncSession, zone_id: str) -> Zone:
    zone = await db.get(Zone, zone_id)
    if zone is None:
        raise HTTPException(status_code=404, detail="Zone not found")
    return zone


async def _table(db: AsyncSession, table_id: str) -> Table:
    table = await db.get(Table, table_id)
    if table is None:
        raise HTTPException(status_code=404, detail="Table not found")
    return table


@router.get("/zones", response_model=list[ZoneRead], dependencies=_staff, summary="Areas of the restaurant")
async def list_zones(db: AsyncSession = Depends(get_db)):
    return (await db.execute(select(Zone).order_by(Zone.sort_order, Zone.name))).scalars().all()


@router.post("/zones", response_model=ZoneRead, status_code=status.HTTP_201_CREATED, dependencies=_admin_only)
async def create_zone(body: ZoneCreate, db: AsyncSession = Depends(get_db)):
    zone = Zone(name=body.name.strip(), sort_order=body.sort_order)
    db.add(zone)
    await db.commit()
    await db.refresh(zone)
    return zone


@router.patch("/zones/{zone_id}", response_model=ZoneRead, dependencies=_admin_only)
async def update_zone(zone_id: str, body: ZoneUpdate, db: AsyncSession = Depends(get_db)):
    zone = await _zone(db, zone_id)
    for field, value in body.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(zone, field, value.strip() if isinstance(value, str) else value)
    await db.commit()
    await db.refresh(zone)
    return zone


@router.delete("/zones/{zone_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_zone(zone_id: str, db: AsyncSession = Depends(get_db)):
    """The zone's tables stay, without a zone."""
    zone = await _zone(db, zone_id)
    for t in (await db.execute(select(Table).where(Table.zone_id == zone.id))).scalars().all():
        t.zone_id = None
    await db.flush()
    await db.delete(zone)
    await db.commit()


@router.patch("/{table_id}", response_model=TableRead, dependencies=_admin_only, summary="Number, seats, zone")
async def update_table(table_id: str, body: TableUpdate, db: AsyncSession = Depends(get_db)):
    table = await _table(db, table_id)
    updates = body.model_dump(exclude_unset=True)
    if updates.get("number") is not None and updates["number"] != table.number:
        taken = (await db.execute(select(Table.id).where(Table.number == updates["number"]))).scalar_one_or_none()
        if taken:
            raise HTTPException(status_code=409, detail=f"Table {updates['number']} already exists")
        # Printed QR codes point at /t/{number}: renumbering means printing that table's card again
        table.number = updates["number"]
    if updates.get("seats") is not None:
        table.seats = updates["seats"]
    if "zone_id" in updates:
        zone_id = updates["zone_id"] or None
        if zone_id:
            await _zone(db, zone_id)
        table.zone_id = zone_id
    events.record(db, {"event": "table_activity", "table_id": table.id})
    await events.commit_and_publish(db)
    await db.refresh(table)
    return table


@router.delete("/{table_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=_admin_only)
async def delete_table(table_id: str, db: AsyncSession = Depends(get_db)):
    table = await _table(db, table_id)
    if (await db.execute(select(Order.id).where(Order.table_id == table.id).limit(1))).first():
        raise HTTPException(status_code=409, detail="This table has orders in its history – keep it")
    if (await db.execute(select(Device.id).where(Device.table_id == table.id).limit(1))).first():
        raise HTTPException(status_code=409, detail="Unpair this table's tablet first")
    await db.delete(table)
    await db.commit()


# --------------------------------------------------------------------------- QR codes
_BASE = re.compile(r"^https?://[A-Za-z0-9.\-]+(:[0-9]{1,5})?$")


def _base(base: str) -> str:
    """The address guests open, e.g. https://app.tablio.com – sent by the owner's browser."""
    base = base.rstrip("/")
    if not _BASE.match(base):
        raise HTTPException(status_code=400, detail="base must look like https://example.com")
    return base


def _guest_url(base: str, table: Table) -> str:
    # The key lets a guest's phone order for this table; rotate it to retire printed cards
    return f"{base}{_setup(table).tablet_path}"


@router.get("/{table_id}/qr.svg", dependencies=_admin_only, summary="The table's QR code (SVG)")
async def table_qr(table_id: str, base: str = Query(...), db: AsyncSession = Depends(get_db)):
    from app.services.pdf import qr_svg

    table = await _table(db, table_id)
    return Response(qr_svg(_guest_url(_base(base), table)), media_type="image/svg+xml")


@router.get("/qr.pdf", dependencies=_admin_only, summary="Printable QR cards: one per A6 page, or 6 on A4")
async def tables_qr_pdf(
    base: str = Query(...),
    layout: Literal["a6", "sheet"] = "sheet",
    table_ids: str = Query(default="", description="Comma-separated; empty = every table"),
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.MANAGE_TABLES)),
):
    from app.services.media import local_file
    from app.services.pdf import QrCard, qr_pdf

    base = _base(base)
    query = select(Table).order_by(Table.number)
    wanted = [t for t in table_ids.split(",") if t]
    if wanted:
        query = query.where(Table.id.in_(wanted))
    tables = (await db.execute(query)).scalars().all()
    if not tables or (wanted and len(tables) != len(set(wanted))):
        raise HTTPException(status_code=404, detail="Table not found")
    zones = {z.id: z.name for z in (await db.execute(select(Zone))).scalars()}
    cards = [QrCard(t.number, _guest_url(base, t), zones.get(t.zone_id or "", "")) for t in tables]
    logo = local_file(actor.tenant.logo_url, actor.tenant.id)
    pdf = qr_pdf(actor.tenant.name, cards, layout, logo)
    name = f"{actor.tenant.slug}-qr-{tables[0].number if len(tables) == 1 else 'all'}.pdf"
    disposition = f'attachment; filename="{name}"'
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": disposition})
