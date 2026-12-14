"""Numbers for the manager board and the reports, computed from orders in the restaurant's time zone.

Revenue counts every order that wasn't voided (the tab, not the payment: guests pay at the end).
Kitchen time is order → ready, for orders that recorded it (Phase 5 onwards).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from statistics import mean
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.menu import MenuItem
from app.models.order import Order, OrderStatus
from app.schemas.reports import ItemRank, SeriesPoint, StationLoad, Totals
from app.services.floor import aware, is_upcoming


def bounds(tz: ZoneInfo, start: date, end_inclusive: date) -> tuple[datetime, datetime]:
    lo = datetime.combine(start, time.min, tzinfo=tz)
    hi = datetime.combine(end_inclusive + timedelta(days=1), time.min, tzinfo=tz)
    return lo.astimezone(timezone.utc), hi.astimezone(timezone.utc)


def period_range(period: str, day: date) -> tuple[date, date]:
    if period == "day":
        return day, day
    if period == "week":
        start = day - timedelta(days=day.weekday())
        return start, start + timedelta(days=6)
    start = day.replace(day=1)
    nxt = (start + timedelta(days=32)).replace(day=1)
    return start, nxt - timedelta(days=1)


def previous_range(period: str, start: date, end: date) -> tuple[date, date]:
    if period == "month":
        prev_end = start - timedelta(days=1)
        return prev_end.replace(day=1), prev_end
    length = (end - start).days + 1
    return start - timedelta(days=length), start - timedelta(days=1)


async def orders_between(db: AsyncSession, lo: datetime, hi: datetime) -> list[Order]:
    rows = await db.execute(
        select(Order).where(Order.created_at >= lo, Order.created_at < hi).order_by(Order.created_at)
    )
    return list(rows.scalars().all())


def order_total(o: Order) -> float:
    return sum(i.subtotal for i in o.items)


def sold(orders: list[Order]) -> list[Order]:
    return [o for o in orders if o.status != OrderStatus.VOIDED]


def kitchen_minutes(o: Order) -> float | None:
    if o.ready_at is None:
        return None
    return (aware(o.ready_at) - aware(o.start_at)).total_seconds() / 60


def totals(orders: list[Order]) -> Totals:
    s = sold(orders)
    revenue = round(sum(order_total(o) for o in s), 2)
    times = [m for o in s if (m := kitchen_minutes(o)) is not None]
    return Totals(
        revenue=revenue,
        orders=len(s),
        avg_order=round(revenue / len(s), 2) if s else 0.0,
        kitchen_min=round(mean(times), 1) if times else None,
    )


def local(o: Order, tz: ZoneInfo) -> datetime:
    return aware(o.created_at).astimezone(tz)


def by_hour(orders: list[Order], tz: ZoneInfo) -> dict[int, list[Order]]:
    out: dict[int, list[Order]] = defaultdict(list)
    for o in sold(orders):
        out[local(o, tz).hour].append(o)
    return out


def by_day(orders: list[Order], tz: ZoneInfo) -> dict[date, list[Order]]:
    out: dict[date, list[Order]] = defaultdict(list)
    for o in sold(orders):
        out[local(o, tz).date()].append(o)
    return out


def day_series(orders: list[Order], tz: ZoneInfo, start: date, end: date) -> list[SeriesPoint]:
    days = by_day(orders, tz)
    out = []
    d = start
    while d <= end:
        os = days.get(d, [])
        out.append(
            SeriesPoint(
                label=d.isoformat(),
                revenue=round(sum(order_total(o) for o in os), 2),
                orders=len(os),
                weekend=d.weekday() >= 5,
            )
        )
        d += timedelta(days=1)
    return out


def hour_series(orders: list[Order], tz: ZoneInfo, compare: list[Order] | None = None) -> list[SeriesPoint]:
    hours = by_hour(orders, tz)
    other = by_hour(compare, tz) if compare is not None else {}
    used = sorted(set(hours) | set(other)) or [12]
    lo, hi = min(used), max(used)
    return [
        SeriesPoint(
            label=f"{h:02d}",
            revenue=round(sum(order_total(o) for o in hours.get(h, [])), 2),
            orders=len(hours.get(h, [])),
            compare=round(sum(order_total(o) for o in other.get(h, [])), 2) if compare is not None else None,
        )
        for h in range(lo, hi + 1)
    ]


def item_ranks(orders: list[Order], menu: list[MenuItem]) -> tuple[list[ItemRank], list[ItemRank]]:
    qty: dict[str, int] = defaultdict(int)
    rev: dict[str, float] = defaultdict(float)
    names: dict[str, str] = {}
    for o in sold(orders):
        for i in o.items:
            qty[i.menu_item_id] += i.quantity
            rev[i.menu_item_id] += i.subtotal
            names[i.menu_item_id] = i.name
    best = sorted(qty, key=lambda k: (-qty[k], -rev[k]))[:10]
    photos = {m.id: m.image_url or "" for m in menu}
    on_menu = [m for m in menu if m.price > 0 or m.sizes]
    worst = sorted(on_menu, key=lambda m: (qty.get(m.id, 0), rev.get(m.id, 0.0), m.name))[:5]
    return (
        [
            ItemRank(
                menu_item_id=k, name=names[k], quantity=qty[k], revenue=round(rev[k], 2), image_url=photos.get(k, "")
            )
            for k in best
        ],
        [
            ItemRank(
                menu_item_id=m.id,
                name=m.name,
                quantity=qty.get(m.id, 0),
                revenue=round(rev.get(m.id, 0.0), 2),
                image_url=m.image_url or "",
            )
            for m in worst
        ],
    )


def heatmap(orders: list[Order], tz: ZoneInfo) -> list[list[int]]:
    grid = [[0] * 24 for _ in range(7)]
    for o in sold(orders):
        t = local(o, tz)
        grid[t.weekday()][t.hour] += 1
    return grid


def station_loads(
    orders: list[Order], stations: list[tuple[str, str]], now: datetime, open_orders: list[Order] | None = None
) -> list[StationLoad]:
    """Queue = items not ticked off in open orders; time = order → item ticked off (or → ready)."""
    queue: dict[str, int] = defaultdict(int)
    for o in open_orders or []:
        if o.status in (OrderStatus.PENDING, OrderStatus.PREPARING) and not is_upcoming(o, now):
            for i in o.items:
                if i.done_at is None:
                    queue[i.station] += i.quantity
    durations: dict[str, list[float]] = defaultdict(list)
    for o in sold(orders):
        for i in o.items:
            end = aware(i.done_at) or aware(o.ready_at)
            if end is not None:
                durations[i.station].append((end - aware(o.start_at)).total_seconds() / 60)
    known = dict(stations)
    codes = list(known) + sorted(set(queue) | set(durations) - set(known))
    return [
        StationLoad(
            code=c,
            name=known.get(c, c),
            queue=queue.get(c, 0),
            avg_min=round(mean(durations[c]), 1) if durations.get(c) else None,
        )
        for c in codes
    ]
