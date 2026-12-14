"""Manager board (live) and reports with CSV / PDF export. Owners and managers (Perm.REPORTS)."""

from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.security import STAFF_ROLES
from app.models.menu import MenuItem
from app.models.order import Order, OrderStatus
from app.models.service import Feedback, RequestKind, RequestStatus, ServiceRequest, TabClosure
from app.models.table import Table
from app.schemas.reports import LiveBoard, RecentClosure, Report, StaffOnShift, WaitingOrder
from app.services import floor as floor_svc
from app.services import reports as rep
from app.services import staff as staff_svc
from app.services.floor import aware, initials
from app.services.staff import staff_name

router = APIRouter()

ONLINE_FOR = timedelta(minutes=5)
Period = Literal["day", "week", "month", "range"]
MAX_RANGE_DAYS = 366


def _tz(actor: Principal) -> ZoneInfo:
    return ZoneInfo(actor.tenant.time_zone)


# ===================================================================
# GET /manager/live – the live board
# ===================================================================
@router.get("/live", response_model=LiveBoard, summary="Live floor, today vs last week, kitchen and staff")
async def live_board(db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.REPORTS))):
    tz = _tz(actor)
    now = datetime.now(timezone.utc)
    local_now = now.astimezone(tz)
    today = local_now.date()
    lo, hi = rep.bounds(tz, today, today)
    week_ago = today - timedelta(days=7)
    lw_lo, lw_hi = rep.bounds(tz, week_ago, week_ago)
    orders_today = await rep.orders_between(db, lo, hi)
    orders_last_week = await rep.orders_between(db, lw_lo, lw_hi)
    # A fair comparison: last week up to the same time of day
    lw_cut = lw_lo + (now - lo)
    so_far_last_week = [o for o in orders_last_week if aware(o.created_at) < lw_cut]

    floor = await floor_svc.floor(db, now)
    open_orders = [o for t in floor for o in t.orders if o.status in floor_svc.OPEN]
    waiting = sorted(
        (
            o
            for o in open_orders
            if o.status in (OrderStatus.PENDING, OrderStatus.PREPARING) and not floor_svc.is_upcoming(o, now)
        ),
        key=lambda o: aware(o.start_at),
    )
    longest = [
        WaitingOrder(
            order_id=o.id,
            table_number=o.table_number,
            status=o.status,
            minutes=round((now - aware(o.start_at)).total_seconds() / 60, 1),
            summary=", ".join(f"{i.quantity}× {i.name}" for i in o.items),
        )
        for o in waiting[:5]
    ]
    settings = actor.config.settings
    last_hour = [o for o in orders_today if aware(o.created_at) >= now - timedelta(hours=1)]
    open_models = list(
        (await db.execute(select(Order).where(Order.status.in_([OrderStatus.PENDING, OrderStatus.PREPARING]))))
        .scalars()
        .all()
    )
    stations = rep.station_loads(
        last_hour, [(s.code, s.name) for s in settings.stations], now, open_orders=open_models
    )

    calls = (
        await db.execute(
            select(ServiceRequest.id).where(
                ServiceRequest.status == RequestStatus.OPEN,
                ServiceRequest.kind.in_([RequestKind.WAITER, RequestKind.WATER]),
            )
        )
    ).all()

    names = await staff_svc.names(db)
    closure = (
        await db.execute(
            select(TabClosure).where(TabClosure.closed_at >= lo).order_by(TabClosure.closed_at.desc()).limit(1)
        )
    ).scalar_one_or_none()
    latest = None
    if closure is not None:
        rating = (
            await db.execute(
                select(Feedback.rating)
                .where(Feedback.session_id == closure.session_id)
                .order_by(Feedback.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        latest = RecentClosure(
            table_number=closure.table.number if closure.table else None,
            total=closure.total,
            payment_method=closure.payment_method,
            minutes=round((aware(closure.closed_at) - aware(closure.seated_at)).total_seconds() / 60)
            if closure.seated_at
            else None,
            rating=rating,
            by=names.get(closure.closed_by or "", ""),
            closed_at=closure.closed_at,
        )

    tables_by_waiter: dict[str, list[int]] = {}
    for t in (await db.execute(select(Table).order_by(Table.number))).scalars().all():
        if t.assigned_waiter_id:
            tables_by_waiter.setdefault(t.assigned_waiter_id, []).append(t.number)
    staff = []
    for user in await staff_svc.members(db, roles=STAFF_ROLES, active_only=True):
        seen = aware(user.last_seen_at)
        name = staff_name(user)
        staff.append(
            StaffOnShift(
                id=user.id,
                name=name,
                initials=initials(name),
                role=user.role,
                online=seen is not None and now - seen < ONLINE_FOR,
                last_seen_at=seen,
                table_numbers=tables_by_waiter.get(user.id, []),
            )
        )
    staff.sort(key=lambda s: (not s.online, s.role != "waiter", s.name.lower()))

    return LiveBoard(
        now=now,
        today=rep.totals(orders_today),
        last_week=rep.totals(so_far_last_week),
        ticket_target_min=settings.ticket_target_min,
        tables_total=len(floor),
        tables_busy=sum(1 for t in floor if t.state != "free"),
        tables_waiting_food=sum(1 for t in floor if t.state == "waiting"),
        open_calls=len(calls),
        active_orders=len(open_orders),
        longest_waiting=longest,
        stations=stations,
        hourly=rep.hour_series(orders_today, tz, compare=orders_last_week),
        latest_closure=latest,
        staff=staff,
    )


# ===================================================================
# GET /manager/reports – day / week / month
# ===================================================================
def _range(period: str, start: date | None, end: date | None) -> tuple[date, date] | None:
    """A chosen range ("range" + start / end), checked; None for day / week / month."""
    if period != "range":
        return None
    if not start or not end:
        raise HTTPException(status_code=422, detail="A range needs start and end dates")
    if end < start:
        raise HTTPException(status_code=422, detail="The range ends before it starts")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise HTTPException(status_code=422, detail=f"A range is at most {MAX_RANGE_DAYS} days")
    return start, end


async def _report(
    db: AsyncSession, actor: Principal, period: str, day: date | None, chosen: tuple[date, date] | None = None
) -> tuple[Report, list]:
    tz = _tz(actor)
    day = day or datetime.now(tz).date()
    start, end = chosen or rep.period_range(period, day)
    prev_start, prev_end = rep.previous_range(period, start, end)
    one_day = start == end
    orders = await rep.orders_between(db, *rep.bounds(tz, start, end))
    previous = await rep.orders_between(db, *rep.bounds(tz, prev_start, prev_end))
    # A single day is too little for a weekly pattern: the heatmap then covers the 4 weeks to that day
    heat_from = start if not one_day else end - timedelta(days=27)
    heat_orders = orders if not one_day else await rep.orders_between(db, *rep.bounds(tz, heat_from, end))
    menu = list((await db.execute(select(MenuItem))).scalars().all())
    best, worst = rep.item_ranks(orders, menu)
    names = await staff_svc.names(db)
    by_waiter: dict[str, list] = {}
    for o in rep.sold(orders):
        by_waiter.setdefault(o.waiter_id or "", []).append(o)
    settings = actor.config.settings
    report = Report(
        period=period,
        start=start,
        end=end,
        totals=rep.totals(orders),
        previous=rep.totals(previous),
        series=rep.hour_series(orders, tz) if one_day else rep.day_series(orders, tz, start, end),
        best_sellers=best,
        worst_sellers=worst,
        heatmap=rep.heatmap(heat_orders, tz),
        heatmap_from=heat_from,
        stations=rep.station_loads(orders, [(s.code, s.name) for s in settings.stations], datetime.now(timezone.utc)),
        by_waiter=sorted(
            (
                {
                    "waiter_id": wid or None,
                    "name": names.get(wid, "") if wid else "",
                    "orders": len(os),
                    "revenue": round(sum(rep.order_total(o) for o in os), 2),
                }
                for wid, os in by_waiter.items()
            ),
            key=lambda w: -w["revenue"],
        ),
    )
    return report, orders


@router.get("/reports", response_model=Report, summary="Revenue, best and worst sellers, busy hours")
async def report(
    period: Period = "day",
    day: date | None = Query(default=None, description="Any local date in the period; default today"),
    start: date | None = Query(default=None, description="period=range: first local date"),
    end: date | None = Query(default=None, description="period=range: last local date (inclusive)"),
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.REPORTS)),
):
    return (await _report(db, actor, period, day, _range(period, start, end)))[0]


@router.get("/reports/export", summary="The report as CSV (one row per order) or PDF (summary)")
async def export_report(
    format: Literal["csv", "pdf"] = "csv",
    period: Period = "day",
    day: date | None = None,
    start: date | None = None,
    end: date | None = None,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.REPORTS)),
):
    data, orders = await _report(db, actor, period, day, _range(period, start, end))
    stem = f"{actor.tenant.slug}-{period}-{data.start.isoformat()}"
    if data.end != data.start:
        stem += f"-{data.end.isoformat()}"
    if format == "csv":
        return Response(
            _csv(orders, _tz(actor), await staff_svc.names(db)),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{stem}.csv"'},
        )
    from app.services.pdf import report_pdf  # reportlab is only loaded for PDFs

    return Response(
        report_pdf(actor.tenant.name, data),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{stem}.pdf"'},
    )


def _csv(orders: list, tz: ZoneInfo, names: dict[str, str]) -> str:
    out = io.StringIO()
    out.write("﻿")  # Excel opens UTF-8 (ë, ç, €) correctly with a BOM
    w = csv.writer(out)
    w.writerow(["order", "date", "time", "table", "waiter", "status", "items", "total", "kitchen_min"])
    for o in orders:
        t = aware(o.created_at).astimezone(tz)
        km = rep.kitchen_minutes(o)
        w.writerow(
            [
                o.id[:8],
                t.date().isoformat(),
                t.strftime("%H:%M"),
                o.table_number or "",
                names.get(o.waiter_id or "", ""),
                o.status,
                "; ".join(f"{i.quantity}x {i.name}" for i in o.items),
                f"{rep.order_total(o):.2f}" if o.status != OrderStatus.VOIDED else "0.00",
                f"{km:.1f}" if km is not None else "",
            ]
        )
    return out.getvalue()
