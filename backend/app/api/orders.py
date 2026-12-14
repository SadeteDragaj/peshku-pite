"""Order CRUD endpoints with pagination and WebSocket event emission."""

from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm, check, has_perm, transition_perm
from app.core.tenant import require_tenant
from app.models.order import Order, OrderStatus
from app.models.table import Table
from app.schemas.menu import PaginatedResponse
from app.schemas.order import OrderCreate, OrderRead, OrderStatusUpdate
from app.services import events
from app.services.ordering import check_idempotency_key, create_order, order_payload

router = APIRouter()

_view = [Depends(require(Perm.ORDERS_VIEW))]

# Valid state transitions: from → {to, …}
_TRANSITIONS: dict[str, set[str]] = {
    OrderStatus.PENDING: {OrderStatus.PREPARING, OrderStatus.VOIDED},
    OrderStatus.PREPARING: {OrderStatus.READY, OrderStatus.VOIDED},
    OrderStatus.READY: {OrderStatus.SERVED, OrderStatus.VOIDED},
    OrderStatus.SERVED: set(),  # terminal
    OrderStatus.VOIDED: set(),  # terminal
}
# One step back (kitchen long-press undo, recall of a completed ticket): from → to
_UNDO: dict[str, str] = {
    OrderStatus.PREPARING: OrderStatus.PENDING,
    OrderStatus.READY: OrderStatus.PREPARING,
    OrderStatus.SERVED: OrderStatus.READY,
}
_STEP_TIME = {
    OrderStatus.PREPARING: "preparing_at",
    OrderStatus.READY: "ready_at",
    OrderStatus.SERVED: "served_at",
}


def stamp(order: Order, new_status: str) -> None:
    """Record when *order* reached *new_status* (the first time; a redo keeps the first time)."""
    field = _STEP_TIME.get(new_status)
    if field and getattr(order, field) is None:
        setattr(order, field, datetime.now(timezone.utc))


def _publish_status(db: AsyncSession, order: Order, old_status: str, **extra) -> None:
    events.record(
        db,
        {
            "event": "order_status_changed",
            "order_id": order.id,
            "table_id": order.table_id,
            "old_status": old_status,
            "new_status": order.status,
            "order": order_payload(order),
            **extra,
        },
    )


# ===================================================================
# POST /orders – place a new order
# ===================================================================
@router.post(
    "/",
    response_model=OrderRead,
    status_code=status.HTTP_201_CREATED,
    summary="Place a new order",
)
async def place_order(
    body: OrderCreate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    _: Principal = Depends(require(Perm.PLACE_ORDER)),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    """Send the same ``Idempotency-Key`` when retrying: the order is created once."""
    table = await db.get(Table, body.table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")
    order, created = await create_order(
        db,
        table,
        body.items,
        body.notes,
        check_idempotency_key(idempotency_key),
        occupy_table=True,
        deliver_at=body.deliver_at,
        payment_method=body.payment_method,
    )
    if not created:
        response.status_code = status.HTTP_200_OK
        response.headers["Idempotent-Replayed"] = "true"
    return order


# ===================================================================
# GET /orders – list orders (paginated, filterable)
# ===================================================================
@router.get(
    "/",
    response_model=PaginatedResponse[OrderRead],
    dependencies=_view,
    summary="List orders (paginated)",
)
async def list_orders(
    db: AsyncSession = Depends(get_db),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    table_id: str | None = None,
    order_status: str | None = Query(None, alias="status"),
    table_number: int | None = Query(None, ge=1),
    day_from: date | None = Query(None, description="Local date (restaurant time zone), inclusive"),
    day_to: date | None = Query(None, description="Local date, inclusive"),
    waiter_id: str | None = None,
):
    """Order history: filter by table, status, waiter and local business days."""
    conditions = []
    if table_id:
        conditions.append(Order.table_id == table_id)
    if order_status:
        conditions.append(Order.status == order_status)
    if waiter_id:
        conditions.append(Order.waiter_id == waiter_id)
    if table_number is not None:
        conditions.append(Order.table_id.in_(select(Table.id).where(Table.number == table_number)))
    tz = ZoneInfo(require_tenant().timezone)
    if day_from:
        conditions.append(Order.created_at >= datetime.combine(day_from, time.min, tzinfo=tz).astimezone(timezone.utc))
    if day_to:
        end = datetime.combine(day_to + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc)
        conditions.append(Order.created_at < end)
    base = select(Order).where(*conditions)
    count_base = select(func.count(Order.id)).where(*conditions)

    base = base.order_by(Order.created_at.desc())

    total = (await db.execute(count_base)).scalar() or 0
    pages = max(1, -(-total // page_size))
    result = await db.execute(base.offset((page - 1) * page_size).limit(page_size))
    rows = result.scalars().all()

    return PaginatedResponse(items=rows, total=total, page=page, page_size=page_size, pages=pages)


# ===================================================================
# GET /orders/completed – the kitchen's recall list
# ===================================================================
@router.get(
    "/completed",
    response_model=list[OrderRead],
    dependencies=_view,
    summary="Most recently completed tickets (ready or served), newest first",
)
async def completed_orders(db: AsyncSession = Depends(get_db), limit: int = Query(20, ge=1, le=50)):
    finished = func.coalesce(Order.served_at, Order.ready_at, Order.updated_at)
    rows = await db.execute(
        select(Order)
        .where(Order.status.in_([OrderStatus.READY, OrderStatus.SERVED]))
        .order_by(finished.desc())
        .limit(limit)
    )
    return rows.scalars().all()


# ===================================================================
# GET /orders/{order_id}
# ===================================================================
@router.get(
    "/{order_id}",
    response_model=OrderRead,
    dependencies=_view,
    summary="Get order details",
)
async def get_order(order_id: str, db: AsyncSession = Depends(get_db)):
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


# ===================================================================
# PATCH /orders/{order_id}/status – update order status
# ===================================================================
@router.patch(
    "/{order_id}/status",
    response_model=OrderRead,
    summary="Update order status (kitchen: preparing/ready, waiter: served, managers: any incl. void)",
)
async def update_order_status(
    order_id: str,
    body: OrderStatusUpdate,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.ORDERS_VIEW)),
):
    # Which transitions this role may make (app.core.permissions)
    check(actor.role, transition_perm(body.status))
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    if order.status == body.status:
        return order  # a retried tap that already went through: nothing to do

    allowed_next = _TRANSITIONS.get(order.status, set())
    if body.status not in allowed_next:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cannot transition from '{order.status}' to '{body.status}'. "
                f"Allowed: {sorted(allowed_next) or 'none (terminal)'}"
            ),
        )

    old_status = order.status
    order.status = body.status
    stamp(order, body.status)
    await db.flush()
    await db.refresh(order)
    _publish_status(db, order, old_status)
    await events.commit_and_publish(db)
    return order


# ===================================================================
# POST /orders/{order_id}/undo – one step back
# ===================================================================
@router.post(
    "/{order_id}/undo",
    response_model=OrderRead,
    summary="Move an order one step back (kitchen undo / recall; served → ready also for waiters)",
)
async def undo_status(
    order_id: str,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.ORDERS_VIEW)),
):
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    back = _UNDO.get(order.status)
    if back is None:
        raise HTTPException(status_code=400, detail=f"Nothing to undo for a '{order.status}' order")
    allowed = has_perm(actor.role, Perm.ORDER_PREP) or (
        order.status == OrderStatus.SERVED and has_perm(actor.role, Perm.ORDER_SERVE)
    )
    if not allowed:
        check(actor.role, Perm.ORDER_PREP)
    old_status = order.status
    order.status = back
    # The step being undone did not happen
    if old_status in _STEP_TIME:
        setattr(order, _STEP_TIME[old_status], None)
    if old_status == OrderStatus.READY:
        order.picked_up_by = order.picked_up_at = None
    await db.flush()
    await db.refresh(order)
    _publish_status(db, order, old_status, undo=True)
    await events.commit_and_publish(db)
    return order


class ItemDone(BaseModel):
    done: bool


# ===================================================================
# PUT /orders/{order_id}/items/{item_id}/done – kitchen ticks an item off
# ===================================================================
@router.put(
    "/{order_id}/items/{item_id}/done",
    response_model=OrderRead,
    dependencies=[Depends(require(Perm.ORDER_PREP))],
    summary="Tick an item off (or back on) on the kitchen display",
)
async def set_item_done(order_id: str, item_id: str, body: ItemDone, db: AsyncSession = Depends(get_db)):
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    item = next((i for i in order.items if i.id == item_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Item not in this order")
    if order.status in (OrderStatus.SERVED, OrderStatus.VOIDED):
        raise HTTPException(status_code=400, detail="This order is already closed")
    if body.done == (item.done_at is not None):
        return order  # a retried tap
    item.done_at = datetime.now(timezone.utc) if body.done else None
    await db.flush()
    await db.refresh(order)
    events.record(
        db,
        {
            "event": "order_item_done",
            "order_id": order.id,
            "item_id": item.id,
            "done": body.done,
            "table_id": order.table_id,
            "order": order_payload(order),
        },
    )
    await events.commit_and_publish(db)
    return order
