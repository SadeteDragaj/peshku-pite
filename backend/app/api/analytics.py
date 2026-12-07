"""Analytics endpoints – daily sales, top items, summary stats.

ORM queries only, so the central tenant filter applies (works on Postgres and SQLite).
Dates are UTC days for now; restaurant-local days come with the Phase 5 reports.
"""

from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_db, require, require_staff_feature
from app.core.permissions import Perm
from app.models.menu import MenuItem
from app.models.order import Order, OrderItem, OrderStatus
from app.schemas.analytics import AnalyticsSummary, DailySales, TopMenuItem

router = APIRouter(dependencies=[Depends(require_staff_feature("analytics"))])

_admin = [Depends(require(Perm.REPORTS))]


@router.get(
    "/daily-sales",
    response_model=AnalyticsSummary,
    dependencies=_admin,
    summary="Daily sales data for charts",
)
async def daily_sales(
    db: AsyncSession = Depends(get_db),
    date_start: date = Query(default=None, alias="from"),
    date_end: date = Query(default=None, alias="to"),
):
    if date_end is None:
        date_end = date.today()
    if date_start is None:
        date_start = date_end - timedelta(days=29)

    # ORM queries (never raw SQL) so the tenant filter applies.
    day = func.date(Order.created_at)
    lo = datetime.combine(date_start, time.min, tzinfo=timezone.utc)
    hi = datetime.combine(date_end + timedelta(days=1), time.min, tzinfo=timezone.utc)
    in_range = (Order.status != OrderStatus.VOIDED, Order.created_at >= lo, Order.created_at < hi)

    daily_q = (
        select(
            day.label("sale_date"),
            func.count(distinct(Order.id)).label("order_count"),
            func.coalesce(func.sum(OrderItem.subtotal), 0).label("total_revenue"),
            func.count(distinct(Order.table_id)).label("tables_served"),
            func.coalesce(func.sum(OrderItem.quantity), 0).label("items_sold"),
        )
        .join(OrderItem, OrderItem.order_id == Order.id)
        .where(*in_range)
        .group_by(day)
        .order_by(day)
    )
    rows = (await db.execute(daily_q)).mappings().all()

    daily = [
        DailySales(
            sale_date=r["sale_date"],
            order_count=int(r["order_count"]),
            total_revenue=round(float(r["total_revenue"]), 2),
            avg_order_value=round(float(r["total_revenue"]) / int(r["order_count"]), 2) if r["order_count"] else 0,
            tables_served=int(r["tables_served"]),
            items_sold=int(r["items_sold"]),
        )
        for r in rows
    ]

    # --- Top menu items -------------------------------------------------
    top_q = (
        select(
            OrderItem.menu_item_id,
            MenuItem.name.label("item_name"),
            func.sum(OrderItem.quantity).label("total_quantity"),
            func.sum(OrderItem.subtotal).label("total_revenue"),
        )
        .join(Order, Order.id == OrderItem.order_id)
        .join(MenuItem, MenuItem.id == OrderItem.menu_item_id)
        .where(*in_range)
        .group_by(OrderItem.menu_item_id, MenuItem.name)
        .order_by(func.sum(OrderItem.quantity).desc())
        .limit(10)
    )
    top_rows = (await db.execute(top_q)).mappings().all()

    top_items = [
        TopMenuItem(
            menu_item_id=r["menu_item_id"],
            item_name=r["item_name"],
            total_quantity=int(r["total_quantity"]),
            total_revenue=round(float(r["total_revenue"]), 2),
        )
        for r in top_rows
    ]

    # --- Aggregates -----------------------------------------------------
    total_revenue = sum(d.total_revenue for d in daily)
    total_orders = sum(d.order_count for d in daily)
    total_items = sum(d.items_sold for d in daily)
    avg_val = round(total_revenue / total_orders, 2) if total_orders else 0

    return AnalyticsSummary(
        period_start=date_start,
        period_end=date_end,
        total_revenue=round(total_revenue, 2),
        total_orders=total_orders,
        avg_order_value=avg_val,
        total_items_sold=total_items,
        daily=daily,
        top_items=top_items,
    )
