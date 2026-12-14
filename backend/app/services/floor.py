"""The live floor: one state per table, shared by the waiter map, the manager board and the
owner's tables page.

A table shows its most urgent state (the order below), so a waiter sees at a glance where to go:

    calling  – a guest called the waiter (or asked for water)
    bill     – a guest asked for the bill
    ready    – food is ready to take out
    waiting  – an order is with the kitchen
    ordering – a guest has something in the basket (the tablet says so)
    seated   – guests are there, nothing open (eating, or seated by a waiter)
    free     – nobody there
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.order import PAID_ON_DELIVERY, Order, OrderStatus
from app.models.service import Feedback, RequestKind, RequestStatus, ServiceRequest
from app.models.table import Table
from app.models.tenant import Zone
from app.schemas.order import OrderRead
from app.schemas.waiter import FloorRequest, FloorTable
from app.services import staff as staff_svc

OPEN = (OrderStatus.PENDING, OrderStatus.PREPARING, OrderStatus.READY)
ORDERING_FOR = timedelta(minutes=15)  # a basket older than this no longer counts as "ordering"


def aware(dt: datetime | None) -> datetime | None:
    """SQLite (tests) hands back naive UTC."""
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def initials(name: str) -> str:
    parts = [p for p in name.replace(".", " ").split() if p]
    if not parts:
        return "?"
    return (parts[0][0] + (parts[1][0] if len(parts) > 1 else parts[0][1:2])).upper()


async def session_orders(db: AsyncSession, tables: list[Table]) -> dict[str, list[Order]]:
    """Each table's orders in its current tab (voided ones left out), oldest first."""
    if not tables:
        return {}
    keys = [(t.id, t.session_id) for t in tables]
    rows = (
        (
            await db.execute(
                select(Order)
                .where(tuple_(Order.table_id, Order.session_id).in_(keys))
                .where(Order.status != OrderStatus.VOIDED)
                .order_by(Order.created_at)
            )
        )
        .scalars()
        .all()
    )
    by_table: dict[str, list[Order]] = defaultdict(list)
    for o in rows:
        by_table[o.table_id].append(o)
    return by_table


def tab_total(orders: list[Order]) -> float:
    """What is on the bill. Hotel orders paid on delivery are not: they'd be charged twice."""
    billed = (o for o in orders if o.status != OrderStatus.VOIDED and o.payment_method not in PAID_ON_DELIVERY)
    return round(sum(i.subtotal for o in billed for i in o.items), 2)


def is_upcoming(order: Order | OrderRead, now: datetime) -> bool:
    """Scheduled for later and not started: the kitchen isn't late with it, nobody is waiting yet."""
    return order.status == OrderStatus.PENDING and order.deliver_at is not None and aware(order.start_at) > now


def table_state(
    table: Table, orders: list[Order], requests: list[ServiceRequest], now: datetime
) -> tuple[str, datetime | None]:
    calls = [r for r in requests if r.kind in (RequestKind.WAITER, RequestKind.WATER)]
    if calls:
        return "calling", min(aware(r.created_at) for r in calls)
    bills = [r for r in requests if r.kind == RequestKind.BILL]
    if bills:
        return "bill", min(aware(r.created_at) for r in bills)
    ready = [o for o in orders if o.status == OrderStatus.READY]
    if ready:
        return "ready", min(aware(o.ready_at or o.updated_at) for o in ready)
    cooking = [
        o for o in orders if o.status in (OrderStatus.PENDING, OrderStatus.PREPARING) and not is_upcoming(o, now)
    ]
    if cooking:
        return "waiting", min(aware(o.start_at) for o in cooking)
    active = aware(table.guest_active_at)
    last_order = aware(orders[-1].created_at) if orders else None
    if active and now - active < ORDERING_FOR and (last_order is None or active > last_order):
        return "ordering", active
    if orders:
        served = [aware(o.served_at or o.updated_at) for o in orders]
        return "seated", max(served)
    if table.occupied:
        return "seated", None
    return "free", None


async def floor(db: AsyncSession, now: datetime | None = None) -> list[FloorTable]:
    now = now or datetime.now(timezone.utc)
    tables = list((await db.execute(select(Table).order_by(Table.number))).scalars().all())
    orders = await session_orders(db, tables)
    requests_by_table: dict[str, list[ServiceRequest]] = defaultdict(list)
    for r in (
        (
            await db.execute(
                select(ServiceRequest)
                .where(ServiceRequest.status == RequestStatus.OPEN)
                .order_by(ServiceRequest.created_at)
            )
        )
        .scalars()
        .all()
    ):
        requests_by_table[r.table_id].append(r)
    zones = {z.id: z.name for z in (await db.execute(select(Zone))).scalars().all()}
    names = await staff_svc.names(db)
    sessions = [t.session_id for t in tables]
    ratings: dict[str, int] = {}
    for fb in (
        (await db.execute(select(Feedback).where(Feedback.session_id.in_(sessions)).order_by(Feedback.created_at)))
        .scalars()
        .all()
    ):
        ratings[fb.session_id] = fb.rating

    result: list[FloorTable] = []
    for t in tables:
        tab = orders.get(t.id, [])
        reqs = [r for r in requests_by_table.get(t.id, []) if r.session_id in ("", t.session_id)]
        state, since = table_state(t, tab, reqs, now)
        firsts = [aware(o.created_at) for o in tab] + [aware(r.created_at) for r in reqs]
        waiter = names.get(t.assigned_waiter_id or "", "")
        result.append(
            FloorTable(
                id=t.id,
                number=t.number,
                seats=t.seats,
                guests=t.party_size,
                zone_id=t.zone_id,
                zone_name=zones.get(t.zone_id or "", ""),
                waiter_id=t.assigned_waiter_id,
                waiter_name=waiter,
                waiter_initials=initials(waiter) if waiter else "",
                state=state,
                since=since,
                seated_at=min(firsts) if firsts else None,
                total=tab_total(tab),
                orders=[OrderRead.model_validate(o) for o in tab],
                requests=[
                    FloorRequest(
                        id=r.id,
                        kind=r.kind,
                        payment_method=r.payment_method,
                        created_at=r.created_at,
                        acknowledged_by=r.acknowledged_by,
                        acknowledged_name=names.get(r.acknowledged_by or "", ""),
                        acknowledged_at=r.acknowledged_at,
                    )
                    for r in reqs
                ],
                ordering_paused=t.ordering_paused,
                rating=ratings.get(t.session_id),
            )
        )
    return result
