"""Waiter-dashboard endpoints: table overview, transfer, split-bill, close order, own report."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm, check, transition_perm
from app.core.security import Role
from app.core.tenant import require_tenant
from app.models.order import Order, OrderItem, OrderStatus
from app.models.service import RequestStatus, ServiceRequest, TabClosure
from app.models.table import Table, new_session_id
from app.schemas.guest import ServiceRequestRead
from app.schemas.order import OrderRead
from app.schemas.waiter import (
    CloseOrderRequest,
    CloseOrderResponse,
    CloseTableRequest,
    CloseTableResponse,
    FloorTable,
    MoveTableRequest,
    MoveTableResponse,
    SeatRequest,
    SplitBillRequest,
    SplitBillResponse,
    TableOverview,
    TransferTableRequest,
    WaiterBrief,
    WaiterDaySummary,
)
from app.services import events, stays
from app.services import floor as floor_svc
from app.services import staff as staff_svc
from app.services.ordering import order_payload
from app.services.staff import staff_name

router = APIRouter()

_floor = [Depends(require(Perm.FLOOR))]
# Who can have tables assigned to them
TABLE_ROLES = (Role.WAITER, Role.MANAGER, Role.OWNER)


async def _waiter_names(db: AsyncSession) -> dict[str, str]:
    return {u.id: staff_name(u) for u in await staff_svc.members(db, roles=TABLE_ROLES)}


# ===================================================================
# GET /waiter/staff – who a table can be handed to
# ===================================================================
@router.get(
    "/staff",
    response_model=list[WaiterBrief],
    dependencies=_floor,
    summary="Active waiters (for transferring a table)",
)
async def waiter_staff(db: AsyncSession = Depends(get_db)):
    users = await staff_svc.members(db, roles=(Role.WAITER,), active_only=True)
    return sorted((WaiterBrief(id=u.id, name=staff_name(u)) for u in users), key=lambda w: w.name.lower())


# ===================================================================
# GET /waiter/tables – table overview with occupancy & active orders
# ===================================================================
@router.get(
    "/tables",
    response_model=list[TableOverview],
    summary="Table overview with occupancy & order status",
)
async def table_overview(
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.FLOOR)),
    mine_only: bool = False,
):
    query = select(Table)
    if mine_only:
        query = query.where(Table.assigned_waiter_id == actor.id)
    query = query.order_by(Table.number)

    tables = (await db.execute(query)).scalars().all()
    names = await _waiter_names(db)
    result: list[TableOverview] = []

    for t in tables:
        # Fetch active (non-terminal) orders for this table
        active = (
            (
                await db.execute(
                    select(Order)
                    .where(Order.table_id == t.id)
                    .where(Order.status.notin_([OrderStatus.SERVED, OrderStatus.VOIDED]))
                    .order_by(Order.created_at)
                )
            )
            .scalars()
            .all()
        )

        total_pending = sum(item.subtotal for o in active for item in o.items)

        result.append(
            TableOverview(
                id=t.id,
                number=t.number,
                seats=t.seats,
                occupied=t.occupied,
                assigned_waiter_id=t.assigned_waiter_id,
                assigned_waiter_name=names.get(t.assigned_waiter_id or "", ""),
                active_orders=[OrderRead.model_validate(o) for o in active],
                total_pending=round(total_pending, 2),
            )
        )

    return result


# ===================================================================
# POST /waiter/tables/{table_id}/transfer
# ===================================================================
@router.post(
    "/tables/{table_id}/transfer",
    response_model=TableOverview,
    dependencies=[Depends(require(Perm.REASSIGN_TABLES))],
    summary="Transfer a table to another waiter (managers)",
)
async def transfer_table(
    table_id: str,
    body: TransferTableRequest,
    db: AsyncSession = Depends(get_db),
):
    table = await db.get(Table, table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")

    # Validate target is an active member who can serve tables
    target = await staff_svc.member(db, body.target_waiter_id)
    if not target or not target.active or target.role not in TABLE_ROLES:
        raise HTTPException(status_code=400, detail="Target user is not a waiter")

    table.assigned_waiter_id = body.target_waiter_id
    events.record(
        db,
        {
            "event": "table_transferred",
            "table_id": table.id,
            "table_number": table.number,
            "new_waiter_id": body.target_waiter_id,
        },
    )
    await events.commit_and_publish(db)
    await db.refresh(table)

    # Return updated overview for this table
    active = (
        (
            await db.execute(
                select(Order)
                .where(Order.table_id == table.id)
                .where(Order.status.notin_([OrderStatus.SERVED, OrderStatus.VOIDED]))
            )
        )
        .scalars()
        .all()
    )

    return TableOverview(
        id=table.id,
        number=table.number,
        seats=table.seats,
        occupied=table.occupied,
        assigned_waiter_id=table.assigned_waiter_id,
        assigned_waiter_name=staff_name(target),
        active_orders=[OrderRead.model_validate(o) for o in active],
        total_pending=round(sum(i.subtotal for o in active for i in o.items), 2),
    )


# ===================================================================
# POST /waiter/orders/{order_id}/split-bill
# ===================================================================
@router.post(
    "/orders/{order_id}/split-bill",
    response_model=SplitBillResponse,
    dependencies=_floor,
    summary="Split an order's bill into multiple sub-orders",
)
async def split_bill(
    order_id: str,
    body: SplitBillRequest,
    db: AsyncSession = Depends(get_db),
):
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status in (OrderStatus.VOIDED,):
        raise HTTPException(status_code=400, detail="Cannot split a voided order")

    # Validate all item IDs belong to this order
    order_item_ids = {item.id for item in order.items}
    all_requested = set()
    for group in body.splits:
        for item_id in group:
            if item_id not in order_item_ids:
                raise HTTPException(status_code=400, detail=f"Item {item_id} not in this order")
            if item_id in all_requested:
                raise HTTPException(status_code=400, detail=f"Item {item_id} appears in multiple groups")
            all_requested.add(item_id)

    if all_requested != order_item_ids:
        raise HTTPException(status_code=400, detail="All items must be assigned to exactly one group")

    # Create new sub-orders
    new_orders: list[Order] = []
    for group in body.splits:
        new_order = Order(
            table_id=order.table_id,
            session_id=order.session_id,
            waiter_id=order.waiter_id,
            notes=f"Split from #{order_id[:8]}",
            status=order.status,
            deliver_at=order.deliver_at,
            payment_method=order.payment_method,
        )
        for item_id in group:
            orig = next(i for i in order.items if i.id == item_id)
            new_order.items.append(
                OrderItem(
                    menu_item_id=orig.menu_item_id,
                    name=orig.name,
                    station=orig.station,
                    size=orig.size,
                    addons=orig.addons,
                    quantity=orig.quantity,
                    unit_price=orig.unit_price,
                    subtotal=orig.subtotal,
                    special_instructions=orig.special_instructions,
                )
            )
        db.add(new_order)
        new_orders.append(new_order)

    # Void the original order
    order.status = OrderStatus.VOIDED
    order.notes = f"{order.notes} [split into {len(new_orders)} orders]".strip()
    await db.flush()
    events.record(
        db,
        {
            "event": "order_split",
            "original_order_id": order_id,
            "table_id": order.table_id,
            "new_order_ids": [o.id for o in new_orders],
        },
    )
    await events.commit_and_publish(db)

    for o in new_orders:
        await db.refresh(o)

    return SplitBillResponse(
        original_order_id=order_id,
        new_orders=[OrderRead.model_validate(o) for o in new_orders],
    )


# ===================================================================
# POST /waiter/orders/{order_id}/close
# ===================================================================
@router.post(
    "/orders/{order_id}/close",
    response_model=CloseOrderResponse,
    summary="Close (serve) or void (managers) an order, free table if no active orders remain",
)
async def close_order(
    order_id: str,
    body: CloseOrderRequest,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.FLOOR)),
):
    check(actor.role, transition_perm(OrderStatus.VOIDED if body.void else OrderStatus.SERVED))
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    new_status = OrderStatus.VOIDED if body.void else OrderStatus.SERVED
    if order.status == new_status:
        # A retried tap that already went through
        return CloseOrderResponse(order_id=order.id, new_status=new_status, table_freed=False)
    if order.status in (OrderStatus.SERVED, OrderStatus.VOIDED):
        raise HTTPException(status_code=400, detail="Order already closed")

    # Validate transition
    if new_status == OrderStatus.SERVED and order.status != OrderStatus.READY:
        raise HTTPException(status_code=400, detail="Can only serve orders that are ready")

    old_status = order.status
    order.status = new_status
    if new_status == OrderStatus.SERVED:
        order.served_at = order.served_at or datetime.now(timezone.utc)
    await db.flush()

    # Check if table can be freed (same transaction)
    remaining = (
        (
            await db.execute(
                select(Order)
                .where(Order.table_id == order.table_id)
                .where(Order.status.notin_([OrderStatus.SERVED, OrderStatus.VOIDED]))
            )
        )
        .scalars()
        .all()
    )

    table_freed = False
    if len(remaining) == 0:
        table = await db.get(Table, order.table_id)
        if table and table.occupied:
            table.occupied = False
            table_freed = True

    events.record(
        db,
        {
            "event": "order_closed",
            "order_id": order.id,
            "table_id": order.table_id,
            "old_status": old_status,
            "new_status": new_status,
            "table_freed": table_freed,
        },
    )
    await events.commit_and_publish(db)

    return CloseOrderResponse(
        order_id=order.id,
        new_status=new_status,
        table_freed=table_freed,
    )


# ===================================================================
# Guest service requests (call waiter / water / bill)
# ===================================================================
@router.get(
    "/requests",
    response_model=list[ServiceRequestRead],
    dependencies=_floor,
    summary="Open guest requests, oldest first",
)
async def open_requests(db: AsyncSession = Depends(get_db)):
    rows = (
        (
            await db.execute(
                select(ServiceRequest)
                .where(ServiceRequest.status == RequestStatus.OPEN)
                .order_by(ServiceRequest.created_at)
            )
        )
        .scalars()
        .all()
    )
    return rows


@router.post(
    "/requests/{request_id}/done",
    response_model=ServiceRequestRead,
    dependencies=_floor,
    summary="Mark a guest request as handled",
)
async def resolve_request(request_id: str, db: AsyncSession = Depends(get_db)):
    req = await db.get(ServiceRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Request not found")
    if req.status == RequestStatus.OPEN:
        req.status = RequestStatus.DONE
        req.resolved_at = datetime.now(timezone.utc)
        events.record(
            db,
            {
                "event": "service_request_closed",
                "request_id": req.id,
                "table_id": req.table_id,
            },
        )
        await events.commit_and_publish(db)
        await db.refresh(req)
    return req


async def reset_table(db: AsyncSession, table: Table) -> None:
    """Guests left: close their open requests, start a fresh tab on the tablet, free the table."""
    now = datetime.now(timezone.utc)
    open_reqs = (
        (
            await db.execute(
                select(ServiceRequest)
                .where(ServiceRequest.table_id == table.id)
                .where(ServiceRequest.status == RequestStatus.OPEN)
            )
        )
        .scalars()
        .all()
    )
    for r in open_reqs:
        r.status = RequestStatus.DONE
        r.resolved_at = now
    table.session_id = new_session_id()
    table.occupied = False
    table.party_size = None
    table.guest_active_at = None
    stays.end(table)
    events.record(
        db,
        {"event": "table_cleared", "table_id": table.id, "table_number": table.number},
    )


async def _unfinished(db: AsyncSession, table: Table) -> list[Order]:
    return list(
        (
            await db.execute(
                select(Order)
                .where(Order.table_id == table.id)
                .where(Order.session_id == table.session_id)
                .where(Order.status.in_([OrderStatus.PENDING, OrderStatus.PREPARING, OrderStatus.READY]))
            )
        )
        .scalars()
        .all()
    )


# ===================================================================
# POST /waiter/tables/{table_id}/clear – guests left, start a fresh tab
# ===================================================================
@router.post(
    "/tables/{table_id}/clear",
    dependencies=_floor,
    summary="Clear a table after guests leave: new tab on its tablet, open requests closed",
)
async def clear_table(table_id: str, db: AsyncSession = Depends(get_db)):
    table = await db.get(Table, table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")

    unfinished = (
        (
            await db.execute(
                select(Order)
                .where(Order.table_id == table.id)
                .where(Order.session_id == table.session_id)
                .where(Order.status.in_([OrderStatus.PENDING, OrderStatus.PREPARING, OrderStatus.READY]))
            )
        )
        .scalars()
        .all()
    )
    if unfinished:
        raise HTTPException(status_code=400, detail="Table still has orders that are not served")
    if table.guest_last_name and (await floor_svc.session_orders(db, [table])).get(table.id):
        raise HTTPException(status_code=400, detail="This room has a bill – check the guest out instead")

    await reset_table(db, table)
    await events.commit_and_publish(db)
    return {"table_id": table.id, "session_id": table.session_id}


# ===================================================================
# GET /waiter/me/summary – the waiter's own day (Reports: "own")
# ===================================================================
@router.get(
    "/me/summary",
    response_model=WaiterDaySummary,
    summary="My sales, orders and tables for one day",
)
async def my_summary(
    day: date | None = Query(default=None, description="Local date, default today"),
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.REPORTS_OWN)),
):
    tz = ZoneInfo(require_tenant().timezone)
    day = day or datetime.now(tz).date()
    lo = datetime.combine(day, time.min, tzinfo=tz).astimezone(timezone.utc)
    hi = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc)
    orders = (
        (
            await db.execute(
                select(Order).where(
                    Order.waiter_id == actor.id,
                    Order.created_at >= lo,
                    Order.created_at < hi,
                    Order.status != OrderStatus.VOIDED,
                )
            )
        )
        .scalars()
        .all()
    )
    revenue = sum(i.subtotal for o in orders for i in o.items)
    by_hour: dict[int, float] = defaultdict(float)
    for o in orders:
        created = o.created_at if o.created_at.tzinfo else o.created_at.replace(tzinfo=timezone.utc)
        by_hour[created.astimezone(tz).hour] += sum(i.subtotal for i in o.items)
    tables = (
        (await db.execute(select(Table.number).where(Table.assigned_waiter_id == actor.id).order_by(Table.number)))
        .scalars()
        .all()
    )
    taken = (
        (
            await db.execute(
                select(ServiceRequest).where(
                    ServiceRequest.acknowledged_by == actor.id,
                    ServiceRequest.acknowledged_at >= lo,
                    ServiceRequest.acknowledged_at < hi,
                )
            )
        )
        .scalars()
        .all()
    )
    waits = [
        (floor_svc.aware(r.acknowledged_at) - floor_svc.aware(r.created_at)).total_seconds()
        for r in taken
        if r.acknowledged_at and r.created_at
    ]
    return WaiterDaySummary(
        day=day,
        revenue=round(revenue, 2),
        orders=len(orders),
        items_sold=sum(i.quantity for o in orders for i in o.items),
        tabs=len({(o.table_id, o.session_id) for o in orders}),
        served=sum(1 for o in orders if o.status == OrderStatus.SERVED),
        table_numbers=list(tables),
        by_hour={h: round(v, 2) for h, v in sorted(by_hour.items())},
        responses=len(waits),
        avg_response_s=round(sum(waits) / len(waits), 1) if waits else None,
    )


# ===================================================================
# Phase 5 – the live floor and what a waiter does on it
# ===================================================================
@router.get("/floor", response_model=list[FloorTable], dependencies=_floor, summary="Every table with its live state")
async def live_floor(db: AsyncSession = Depends(get_db)):
    return await floor_svc.floor(db)


async def _table(db: AsyncSession, table_id: str) -> Table:
    table = await db.get(Table, table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")
    return table


@router.post("/tables/{table_id}/seat", dependencies=_floor, summary="Guests sat down (walk-in without the tablet)")
async def seat_table(table_id: str, body: SeatRequest | None = None, db: AsyncSession = Depends(get_db)):
    table = await _table(db, table_id)
    guests = body.guests if body else None
    if not table.occupied or (guests is not None and guests != table.party_size):
        table.occupied = True
        if guests is not None:
            table.party_size = guests
        events.record(db, {"event": "table_activity", "table_id": table.id, "seated": True})
        await events.commit_and_publish(db)
    return {"table_id": table.id, "occupied": True, "guests": table.party_size}


@router.post(
    "/requests/{request_id}/ack",
    response_model=ServiceRequestRead,
    summary="\"On my way\": take a guest call so other waiters see it is handled",
)
async def acknowledge_request(
    request_id: str, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.FLOOR))
):
    req = await db.get(ServiceRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Request not found")
    if req.status != RequestStatus.OPEN:
        raise HTTPException(status_code=400, detail="This request is already handled")
    if req.acknowledged_by is None:  # the first waiter keeps it; a second tap changes nothing
        req.acknowledged_by = actor.id
        req.acknowledged_at = datetime.now(timezone.utc)
        events.record(
            db,
            {
                "event": "service_request_acknowledged",
                "request_id": req.id,
                "table_id": req.table_id,
                "by": actor.id,
            },
        )
        await events.commit_and_publish(db)
        await db.refresh(req)
    return req


@router.post(
    "/orders/{order_id}/pickup",
    response_model=OrderRead,
    summary="\"Got it, bringing it\": take a ready order so other waiters see it",
)
async def pick_up_order(
    order_id: str, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.FLOOR))
):
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status != OrderStatus.READY:
        raise HTTPException(status_code=400, detail="Only a ready order can be picked up")
    if order.picked_up_by is None:
        order.picked_up_by = actor.id
        order.picked_up_at = datetime.now(timezone.utc)
        await db.flush()
        events.record(
            db,
            {
                "event": "order_picked_up",
                "order_id": order.id,
                "table_id": order.table_id,
                "by": actor.id,
            },
        )
        await events.commit_and_publish(db)
        await db.refresh(order)
    return order


@router.post(
    "/tables/{table_id}/serve",
    response_model=list[OrderRead],
    summary="Mark everything ready at this table as served",
)
async def serve_table(
    table_id: str, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.FLOOR))
):
    check(actor.role, Perm.ORDER_SERVE)
    table = await _table(db, table_id)
    ready = [o for o in await _unfinished(db, table) if o.status == OrderStatus.READY]
    now = datetime.now(timezone.utc)
    for order in ready:
        order.status = OrderStatus.SERVED
        order.served_at = order.served_at or now
    await db.flush()
    for order in ready:
        await db.refresh(order)
        events.record(
            db,
            {
                "event": "order_status_changed",
                "order_id": order.id,
                "table_id": order.table_id,
                "old_status": OrderStatus.READY,
                "new_status": OrderStatus.SERVED,
                "order": order_payload(order),
            },
        )
    await events.commit_and_publish(db)
    return ready


@router.post(
    "/tables/{table_id}/move",
    response_model=MoveTableResponse,
    dependencies=_floor,
    summary="Move a table's guests to another table, or merge them into a table that has guests",
)
async def move_table(table_id: str, body: MoveTableRequest, db: AsyncSession = Depends(get_db)):
    source = await _table(db, table_id)
    target = await _table(db, body.to_table_id)
    if source.id == target.id:
        raise HTTPException(status_code=400, detail="Pick another table")
    orders = (
        (
            await db.execute(
                select(Order).where(Order.table_id == source.id, Order.session_id == source.session_id)
            )
        )
        .scalars()
        .all()
    )
    if not orders:
        raise HTTPException(status_code=400, detail="Nothing to move: this table has no orders")
    if target.guest_last_name:  # a hotel guest never gets another guest's bill
        raise HTTPException(status_code=409, detail="room_occupied")
    target_has_guests = bool(
        (
            await db.execute(
                select(Order.id)
                .where(Order.table_id == target.id, Order.session_id == target.session_id)
                .where(Order.status != OrderStatus.VOIDED)
                .limit(1)
            )
        ).first()
    ) or target.occupied
    for o in orders:
        o.table_id = target.id
        o.session_id = target.session_id
    open_reqs = (
        (
            await db.execute(
                select(ServiceRequest).where(
                    ServiceRequest.table_id == source.id, ServiceRequest.status == RequestStatus.OPEN
                )
            )
        )
        .scalars()
        .all()
    )
    for r in open_reqs:  # a bill or waiter call follows the guests
        r.table_id = target.id
        r.session_id = target.session_id
    target.occupied = True
    if source.party_size:  # the guests come along; merged tables add up
        target.party_size = (target.party_size or 0) + source.party_size
    if target.assigned_waiter_id is None:
        target.assigned_waiter_id = source.assigned_waiter_id
    if source.guest_last_name:  # the stay moves too; the guest confirms their name at the new room
        target.guest_last_name, target.checkout_at = source.guest_last_name, source.checkout_at
        stays.note_success(target)
    await db.flush()
    await reset_table(db, source)
    events.record(
        db,
        {
            "event": "order_moved",
            "table_id": target.id,
            "from_table_id": source.id,
            "from_table_number": source.number,
            "table_number": target.number,
            "merged": target_has_guests,
        },
    )
    await events.commit_and_publish(db)
    return MoveTableResponse(
        from_table_id=source.id, to_table_id=target.id, merged=target_has_guests, orders_moved=len(orders)
    )


@router.post(
    "/tables/{table_id}/close",
    response_model=CloseTableResponse,
    summary="Guests paid: record the payment and free the table for the next guests",
)
async def close_table(
    table_id: str,
    body: CloseTableRequest,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.FLOOR)),
):
    table = await _table(db, table_id)
    if await _unfinished(db, table):
        raise HTTPException(status_code=400, detail="Serve or void the open orders first")
    tab = (await floor_svc.session_orders(db, [table])).get(table.id, [])
    total = floor_svc.tab_total(tab)
    seated = [floor_svc.aware(o.created_at) for o in tab]
    session_id = table.session_id
    if tab:
        db.add(
            TabClosure(
                table_id=table.id,
                session_id=session_id,
                total=total,
                payment_method=body.payment_method,
                seated_at=min(seated) if seated else None,
                closed_by=actor.id,
            )
        )
        events.record(
            db,
            {
                "event": "tab_closed",
                "table_id": table.id,
                "table_number": table.number,
                "total": total,
                "payment_method": body.payment_method,
            },
        )
    await reset_table(db, table)
    await events.commit_and_publish(db)
    return CloseTableResponse(table_id=table.id, total=total, payment_method=body.payment_method, session_id=session_id)
