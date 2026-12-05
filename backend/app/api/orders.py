"""Order CRUD endpoints with pagination and WebSocket event emission."""

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm, check, transition_perm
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
    order, created = await create_order(db, table, body.items, body.notes, check_idempotency_key(idempotency_key))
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
):
    base = select(Order)
    count_base = select(func.count(Order.id))

    if table_id:
        base = base.where(Order.table_id == table_id)
        count_base = count_base.where(Order.table_id == table_id)
    if order_status:
        base = base.where(Order.status == order_status)
        count_base = count_base.where(Order.status == order_status)

    base = base.order_by(Order.created_at.desc())

    total = (await db.execute(count_base)).scalar() or 0
    pages = max(1, -(-total // page_size))
    result = await db.execute(base.offset((page - 1) * page_size).limit(page_size))
    rows = result.scalars().all()

    return PaginatedResponse(items=rows, total=total, page=page, page_size=page_size, pages=pages)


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
    await db.flush()
    await db.refresh(order)
    events.record(
        db,
        {
            "event": "order_status_changed",
            "order_id": order.id,
            "table_id": order.table_id,
            "branch_id": order.branch_id,
            "old_status": old_status,
            "new_status": order.status,
            "order": order_payload(order),
        },
    )
    await events.commit_and_publish(db)
    return order
