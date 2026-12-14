"""Guest API used by the tablet on each table.

Mounted at ``/api/guest/{slug}`` (and, for pre-tenancy tablets, ``/api/guest`` which resolves
to settings.LEGACY_TENANT_SLUG). The tenant is resolved from the URL before any route runs
(``app.core.tenant_resolver``); ``guest_tenant`` hands it to the routes that need the row.
Features switched off for the tenant (``Tenant.features``) are refused with 403 ``feature_off``.

Tablets don't log in. Each table has a secret ``device_key``; the tablet sends it
in the ``X-Table-Key`` header with every table-scoped call.

In a hotel (``settings.venue``) the table is a room and the key, printed in the room's QR code, is
not enough: the guest confirms their last name once (``/tables/{number}/verify``) and the phone
then also sends ``X-Stay-Token`` (``app.services.stays``) – else 401 ``stay_required``.
"""

import hmac
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.tables import TabletSetup, _setup
from app.api.tenant import TenantConfigOut, tenant_config
from app.core.config import settings
from app.core.deps import get_db, guest_tenant, require_feature
from app.core.tenant_config import is_hotel, read_features, read_settings
from app.models.menu import MenuCategory
from app.models.order import DELIVERY_LEAD, Order, OrderStatus
from app.models.service import Feedback, RequestKind, RequestStatus, ServiceRequest
from app.models.table import Table
from app.models.tenant import Tenant
from app.schemas.guest import (
    FeedbackCreate,
    GuestActivity,
    GuestCategory,
    GuestStay,
    GuestTab,
    GuestTable,
    ServiceRequestCreate,
    ServiceRequestRead,
    StayVerify,
)
from app.schemas.order import OrderCreate, OrderItemCreate, OrderRead
from app.services import events, stays
from app.services.floor import aware, tab_total
from app.services.ordering import check_idempotency_key, create_order

router = APIRouter(dependencies=[Depends(guest_tenant)])


class GuestOrderCreate(OrderCreate):
    """Same as OrderCreate but the table comes from the URL, not the body."""

    table_id: str = ""
    items: list[OrderItemCreate]


async def table_by_key(
    _tenant: Tenant = Depends(guest_tenant),
    number: int = Path(..., ge=1),
    x_table_key: str = Header(..., alias="X-Table-Key"),
    db: AsyncSession = Depends(get_db),
) -> Table:
    table = (await db.execute(select(Table).where(Table.number == number))).scalar_one_or_none()
    if table is None or not hmac.compare_digest(table.device_key, x_table_key):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown table or wrong table key")
    return table


async def table_from_key(
    tenant: Tenant = Depends(guest_tenant),
    table: Table = Depends(table_by_key),
    x_stay_token: str | None = Header(default=None, alias="X-Stay-Token"),
) -> Table:
    """The table this device may act for. Every table-scoped route but ``verify`` goes through here."""
    if is_hotel(tenant) and not stays.token_ok(table, x_stay_token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="stay_required")
    return table


def _hotel_only(tenant: Tenant = Depends(guest_tenant)) -> None:
    if not is_hotel(tenant):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")


# ===================================================================
# Restaurant & menu (public)
# ===================================================================
@router.get(
    "/restaurant", response_model=TenantConfigOut, summary="Same as GET /api/tenant/config (older tablet bundles)"
)
async def guest_restaurant_info(tenant: Tenant = Depends(guest_tenant)):
    return tenant_config(tenant)


@router.get("/demo/tables", response_model=list[TabletSetup], summary="DEMO_MODE only: every table's tablet link")
async def demo_tables(db: AsyncSession = Depends(get_db)):
    if not settings.DEMO_MODE:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    tables = (await db.execute(select(Table).order_by(Table.number))).scalars().all()
    return [_setup(t) for t in tables]


@router.get("/menu", response_model=list[GuestCategory], summary="Full menu for the tablet, incl. sold-out items")
async def guest_menu(db: AsyncSession = Depends(get_db)):
    cats = (await db.execute(select(MenuCategory).order_by(MenuCategory.sort_order))).scalars().all()
    result = []
    for c in cats:
        cat = GuestCategory.model_validate(c)
        cat.items = sorted(cat.items, key=lambda i: (i.sort_order, i.name))
        result.append(cat)
    return result


# ===================================================================
# Hotel rooms
# ===================================================================
def _stay(room: Table) -> GuestStay:
    return GuestStay(
        room_number=room.number,
        guest_last_name=room.guest_last_name or "",
        checkout_at=aware(room.checkout_at),
        stay_token=stays.token_for(room),
        delivery_lead_min=int(DELIVERY_LEAD.total_seconds() // 60),
    )


@router.post(
    "/tables/{number}/verify",
    response_model=GuestStay,
    summary="Hotel: the guest confirms their last name and gets this stay's token",
    dependencies=[Depends(_hotel_only)],
)
async def verify_stay(body: StayVerify, room: Table = Depends(table_by_key), db: AsyncSession = Depends(get_db)):
    """A wrong name and a vacant room get the same answer, so nobody learns which rooms are taken.
    After 5 wrong names the room refuses every name for 5 minutes; signed-in phones keep working."""
    # Lock the row: guesses sent at the same time are counted one after the other
    await db.refresh(room, with_for_update=True)
    now = datetime.now(timezone.utc)
    wait = stays.locked_for(room, now)
    if wait:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="verify_locked", headers={"Retry-After": str(wait)}
        )
    if not (stays.is_active(room, now) and stays.same_name(body.last_name, room.guest_last_name or "")):
        stays.note_failure(room, now)
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="stay_not_found")
    stays.note_success(room)
    await db.commit()
    return _stay(room)


@router.get(
    "/tables/{number}/stay",
    response_model=GuestStay,
    summary="Hotel: the stay this phone is signed in to",
    dependencies=[Depends(_hotel_only)],
)
async def guest_stay(room: Table = Depends(table_from_key)):
    return _stay(room)


# ===================================================================
# Table-scoped
# ===================================================================
@router.get("/tables/{number}", response_model=GuestTable, summary="Check the tablet's key and get table info")
async def guest_table(table: Table = Depends(table_from_key), db: AsyncSession = Depends(get_db)):
    return GuestTable(
        id=table.id,
        number=table.number,
        seats=table.seats,
        session_id=table.session_id,
        ordering_paused=await _ordering_paused(db, table),
    )


async def _ordering_paused(db: AsyncSession, table: Table) -> bool:
    if table.ordering_paused:
        return True
    tenant = await db.get(Tenant, table.tenant_id)
    return tenant is None or read_settings(tenant.settings).ordering_paused


@router.post(
    "/tables/{number}/orders",
    response_model=OrderRead,
    status_code=status.HTTP_201_CREATED,
    summary="Send an order from the table straight to the kitchen",
)
async def guest_place_order(
    body: GuestOrderCreate,
    response: Response,
    tenant: Tenant = Depends(guest_tenant),
    table: Table = Depends(table_from_key),
    db: AsyncSession = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    """The tablet sends a fresh ``Idempotency-Key`` per order and reuses it on every retry
    (lost connection, offline queue), so a guest's order is never placed twice."""
    if not body.items:
        raise HTTPException(status_code=400, detail="Order is empty")
    if is_hotel(tenant) and body.payment_method is None:
        raise HTTPException(status_code=400, detail="payment_required")
    key = check_idempotency_key(idempotency_key)
    if await _ordering_paused(db, table):
        # A retry of an order that already went through still gets its order back
        if not key or (await db.execute(select(Order.id).where(Order.client_request_id == key))).first() is None:
            # The tablet keeps the cart and tells the guest to ask a waiter
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="ordering_paused")
    order, created = await create_order(
        db,
        table,
        body.items,
        body.notes,
        key,
        occupy_table=True,
        deliver_at=body.deliver_at,
        payment_method=body.payment_method,
        within_hours=True,
    )
    if not created:
        response.status_code = status.HTTP_200_OK
        response.headers["Idempotent-Replayed"] = "true"
    return order


ACTIVITY_EVERY = timedelta(minutes=1)


@router.post(
    "/tables/{number}/activity",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="The guest has something in the basket (waiters see the table as 'ordering')",
)
async def guest_activity(
    body: GuestActivity, table: Table = Depends(table_from_key), db: AsyncSession = Depends(get_db)
):
    now = datetime.now(timezone.utc)
    last = table.guest_active_at
    if last is not None and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    if body.basket > 0 and (last is None or now - last > ACTIVITY_EVERY):
        table.guest_active_at = now
    elif body.basket == 0 and last is not None:
        table.guest_active_at = None
    else:
        return  # nothing the waiters don't already see (at most one write a minute per table)
    events.record(db, {"event": "table_activity", "table_id": table.id})
    await events.commit_and_publish(db)


@router.get("/tables/{number}/tab", response_model=GuestTab, summary="This table's orders and running total")
async def guest_tab(table: Table = Depends(table_from_key), db: AsyncSession = Depends(get_db)):
    orders = (
        (
            await db.execute(
                select(Order)
                .where(Order.table_id == table.id)
                .where(Order.session_id == table.session_id)
                .where(Order.status != OrderStatus.VOIDED)
                .order_by(Order.created_at)
            )
        )
        .scalars()
        .all()
    )
    total = round(sum(i.subtotal for o in orders for i in o.items), 2)
    return GuestTab(
        table_number=table.number,
        session_id=table.session_id,
        orders=[OrderRead.model_validate(o) for o in orders],
        total=total,
        due=tab_total(list(orders)),
    )


@router.get("/tables/{number}/requests", response_model=list[ServiceRequestRead], summary="Open requests")
async def guest_open_requests(table: Table = Depends(table_from_key), db: AsyncSession = Depends(get_db)):
    rows = (
        (
            await db.execute(
                select(ServiceRequest)
                .where(ServiceRequest.table_id == table.id)
                .where(ServiceRequest.status == RequestStatus.OPEN)
                .order_by(ServiceRequest.created_at)
            )
        )
        .scalars()
        .all()
    )
    return rows


@router.post(
    "/tables/{number}/requests",
    response_model=ServiceRequestRead,
    status_code=status.HTTP_201_CREATED,
    summary="Call the waiter, ask for water, or request the bill",
)
async def guest_create_request(
    body: ServiceRequestCreate,
    table: Table = Depends(table_from_key),
    db: AsyncSession = Depends(get_db),
):
    tenant = await db.get(Tenant, table.tenant_id)
    features = read_features(tenant.features if tenant else None)
    if not (features.request_bill if body.kind == RequestKind.BILL else features.call_waiter):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="feature_off")
    if body.kind == RequestKind.BILL and not body.payment_method:
        raise HTTPException(status_code=400, detail="Choose cash or card")

    # One open request per kind – a second tap just returns the existing one
    existing = (
        await db.execute(
            select(ServiceRequest)
            .where(ServiceRequest.table_id == table.id)
            .where(ServiceRequest.kind == body.kind)
            .where(ServiceRequest.status == RequestStatus.OPEN)
        )
    ).scalar_one_or_none()
    if existing:
        if body.payment_method and existing.payment_method != body.payment_method:
            existing.payment_method = body.payment_method
            await db.commit()
            await db.refresh(existing)
        return existing

    req = ServiceRequest(
        table_id=table.id,
        session_id=table.session_id,
        kind=body.kind,
        payment_method=body.payment_method if body.kind == RequestKind.BILL else "",
    )
    db.add(req)
    await db.flush()
    await db.refresh(req)
    events.record(
        db,
        {"event": "service_request", "request": ServiceRequestRead.model_validate(req).model_dump(mode="json")},
    )
    await events.commit_and_publish(db)
    return req


@router.delete(
    "/tables/{number}/requests/{request_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Cancel an open request (e.g. guest tapped 'call waiter' by mistake)",
)
async def guest_cancel_request(
    request_id: str,
    table: Table = Depends(table_from_key),
    db: AsyncSession = Depends(get_db),
):
    req = await db.get(ServiceRequest, request_id)
    if not req or req.table_id != table.id:
        raise HTTPException(status_code=404, detail="Request not found")
    if req.status == RequestStatus.OPEN:
        req.status = RequestStatus.CANCELLED
        req.resolved_at = datetime.now(timezone.utc)
        events.record(
            db,
            {
                "event": "service_request_closed",
                "request_id": req.id,
                "table_id": table.id,
            },
        )
        await events.commit_and_publish(db)


@router.post(
    "/tables/{number}/feedback",
    status_code=status.HTTP_201_CREATED,
    summary="Post-meal rating",
    dependencies=[Depends(require_feature("ratings"))],
)
async def guest_feedback(
    body: FeedbackCreate,
    table: Table = Depends(table_from_key),
    db: AsyncSession = Depends(get_db),
):
    fb = Feedback(
        table_id=table.id,
        session_id=table.session_id,
        rating=body.rating,
        tags=body.tags,
        comment=body.comment.strip(),
    )
    db.add(fb)
    await db.commit()
    return {"ok": True}
