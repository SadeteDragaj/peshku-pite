"""Order-building logic shared by the staff and guest order endpoints.

Prices are always computed here from the menu – never trusted from the client.
"""

import logging
import re
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.tenant_config import is_hotel
from app.models.menu import MenuItem
from app.models.order import DELIVERY_LEAD, Order, OrderItem, PaymentMethod
from app.models.table import Table
from app.models.tenant import Tenant
from app.schemas.order import OrderItemCreate, OrderRead
from app.services import events, menu_hours, stays

log = logging.getLogger("tablio.orders")


async def build_order_item(line: OrderItemCreate, db: AsyncSession) -> OrderItem:
    menu_item = await db.get(MenuItem, line.menu_item_id)
    if not menu_item:
        raise HTTPException(status_code=404, detail=f"Menu item {line.menu_item_id} not found")
    if not menu_item.available:
        raise HTTPException(status_code=400, detail=f"Menu item '{menu_item.name}' is not available")

    # Size: required when the item offers sizes, rejected when it doesn't
    sizes = {s["code"]: float(s["price"]) for s in (menu_item.sizes or [])}
    if sizes:
        if line.size not in sizes:
            raise HTTPException(status_code=400, detail=f"Choose a size for '{menu_item.name}': {sorted(sizes)}")
        unit_price = sizes[line.size]
    else:
        if line.size:
            raise HTTPException(status_code=400, detail=f"'{menu_item.name}' has no size options")
        unit_price = float(menu_item.price)

    if unit_price <= 0:
        raise HTTPException(status_code=400, detail=f"'{menu_item.name}' has no price set yet")

    # Add-ons
    offered = {a["id"]: a for a in (menu_item.addons or [])}
    chosen: list[dict] = []
    for addon_id in dict.fromkeys(line.addon_ids):  # de-duplicate, keep order
        addon = offered.get(addon_id)
        if not addon:
            raise HTTPException(status_code=400, detail=f"Add-on '{addon_id}' not offered for '{menu_item.name}'")
        chosen.append({"id": addon["id"], "name": addon["name"], "price": float(addon["price"])})
        unit_price += float(addon["price"])

    # Option groups (modifiers): every chosen option must exist; required groups need a choice;
    # no group may get more than its max
    picked = list(dict.fromkeys(line.option_ids))
    known = {o["id"]: (g, o) for g in (menu_item.option_groups or []) for o in g.get("options", [])}
    unknown = [oid for oid in picked if oid not in known]
    if unknown:
        raise HTTPException(status_code=400, detail=f"Option '{unknown[0]}' not offered for '{menu_item.name}'")
    for group in menu_item.option_groups or []:
        count = sum(1 for oid in picked if known[oid][0]["id"] == group["id"])
        if group.get("required") and count == 0:
            raise HTTPException(status_code=400, detail=f"Choose {group['name']} for '{menu_item.name}'")
        if group.get("max") and count > group["max"]:
            raise HTTPException(
                status_code=400, detail=f"At most {group['max']} × {group['name']} for '{menu_item.name}'"
            )
    for oid in picked:
        group, option = known[oid]
        chosen.append(
            {"id": option["id"], "name": option["name"], "price": float(option.get("price", 0)), "group": group["name"]}
        )
        unit_price += float(option.get("price", 0))

    unit_price = round(unit_price, 2)
    return OrderItem(
        menu_item_id=menu_item.id,
        name=menu_item.name,
        station=menu_item.station,
        size=line.size,
        addons=chosen,
        quantity=line.quantity,
        unit_price=unit_price,
        subtotal=round(unit_price * line.quantity, 2),
        special_instructions=line.special_instructions.strip(),
    )


def order_payload(order: Order) -> dict:
    """JSON-safe order dict for WebSocket events."""
    return OrderRead.model_validate(order).model_dump(mode="json")


# ---------------------------------------------------------------------------
# Creating an order – idempotent
# ---------------------------------------------------------------------------
IDEMPOTENCY_KEY = re.compile(r"^[A-Za-z0-9_\-:.]{8,64}$")


def check_idempotency_key(key: str | None) -> str | None:
    if key is not None and not IDEMPOTENCY_KEY.match(key):
        raise HTTPException(status_code=400, detail="Idempotency-Key must be 8–64 letters, digits, - _ : .")
    return key


async def _order_with_key(db: AsyncSession, key: str) -> Order | None:
    return (await db.execute(select(Order).where(Order.client_request_id == key))).scalar_one_or_none()


def _replay(order: Order, table: Table, key: str) -> Order:
    if order.table_id != table.id:
        raise HTTPException(status_code=409, detail="This Idempotency-Key was already used for another order")
    log.info("order replayed", extra={"order_id": order.id, "table_number": table.number, "idempotency_key": key})
    return order


# Time to fill the basket after picking the earliest slot
SLOT_GRACE = timedelta(minutes=10)
# Scheduling for a room nobody is checked in to (staff, before the guest arrives)
MAX_AHEAD = timedelta(days=7)


async def _check_delivery(
    db: AsyncSession, table: Table, deliver_at: datetime | None, payment: PaymentMethod | None
) -> None:
    """Only hotels schedule orders and choose how to pay; the time must be doable and in the stay."""
    if deliver_at is None and payment is None:
        return
    tenant = await db.get(Tenant, table.tenant_id)
    if tenant is None or not is_hotel(tenant):
        raise HTTPException(status_code=400, detail="not_a_hotel")
    if deliver_at is None:
        return
    now = datetime.now(timezone.utc)
    if deliver_at < now + DELIVERY_LEAD - SLOT_GRACE:
        raise HTTPException(status_code=400, detail="delivery_too_soon")
    if stays.is_active(table, now):
        if deliver_at > stays.aware(table.checkout_at):
            raise HTTPException(status_code=400, detail="delivery_after_checkout")
    elif deliver_at > now + MAX_AHEAD:
        raise HTTPException(status_code=400, detail="delivery_too_late")


def _check_served(order: Order, items: dict[str, MenuItem], tenant: Tenant | None) -> None:
    """A hotel guest can't have breakfast at midnight (staff may make an exception)."""
    if tenant is None or not is_hotel(tenant):
        return
    at = order.deliver_at or datetime.now(timezone.utc)
    if not all(menu_hours.is_served(items[i.menu_item_id].category, at, tenant.time_zone) for i in order.items):
        raise HTTPException(status_code=400, detail="not_served_then")


async def create_order(
    db: AsyncSession,
    table: Table,
    lines: list[OrderItemCreate],
    notes: str = "",
    idempotency_key: str | None = None,
    occupy_table: bool = False,
    deliver_at: datetime | None = None,
    payment_method: PaymentMethod | None = None,
    within_hours: bool = False,
) -> tuple[Order, bool]:
    """Create an order for *table* and publish ``order_created``. Returns ``(order, created)``.

    The same *idempotency_key* always yields the same order: a retry after a lost response,
    a tablet's offline queue sending again, or two taps at once never make a second order
    (the database's unique (tenant_id, client_request_id) settles concurrent duplicates).
    """
    from app.api.inventory import consume_for_order  # api module imports this one

    if idempotency_key:
        existing = await _order_with_key(db, idempotency_key)
        if existing is not None:
            return _replay(existing, table, idempotency_key), False
    # After the replay: a retry must get its order back even if its slot is too soon by now
    await _check_delivery(db, table, deliver_at, payment_method)

    order = Order(
        table_id=table.id,
        session_id=table.session_id,
        waiter_id=table.assigned_waiter_id,
        notes=notes,
        client_request_id=idempotency_key,
        deliver_at=deliver_at.astimezone(timezone.utc) if deliver_at else None,
        payment_method=payment_method or "",
    )
    for line in lines:
        order.items.append(await build_order_item(line, db))
    if within_hours:
        known = {line.menu_item_id: await db.get(MenuItem, line.menu_item_id) for line in lines}
        _check_served(order, known, await db.get(Tenant, table.tenant_id))
    if occupy_table:
        table.occupied = True
    db.add(order)
    try:
        await db.flush()  # a concurrent duplicate fails here, on the unique key
        for line in lines:
            await consume_for_order(order.id, line.menu_item_id, line.quantity, db)
        await db.refresh(order)
        events.record(
            db,
            {
                "event": "order_created",
                "order_id": order.id,
                "table_id": table.id,
                "table_number": table.number,
                "status": order.status,
                "order": order_payload(order),
            },
        )
        await events.commit_and_publish(db)
    except IntegrityError:
        await db.rollback()
        events.discard(db)
        existing = await _order_with_key(db, idempotency_key) if idempotency_key else None
        if existing is None:
            raise
        return _replay(existing, table, idempotency_key), False
    log.info(
        "order created",
        extra={
            "order_id": order.id,
            "table_number": table.number,
            "items": len(lines),
            "idempotency_key": idempotency_key,
        },
    )
    return order, True
