"""Schemas for the manager's live board and the reports (Phase 5)."""

from datetime import date, datetime

from pydantic import BaseModel


class Totals(BaseModel):
    revenue: float = 0.0
    orders: int = 0
    avg_order: float = 0.0
    kitchen_min: float | None = None  # average order → ready, minutes


class SeriesPoint(BaseModel):
    label: str  # "19" (hour) or "2026-11-28" (day)
    revenue: float = 0.0
    orders: int = 0
    compare: float | None = None  # same hour last week (live board); None in reports
    weekend: bool = False


class WaitingOrder(BaseModel):
    order_id: str
    table_number: int | None
    status: str
    minutes: float
    summary: str


class StationLoad(BaseModel):
    code: str
    name: str
    queue: int  # items still to make
    avg_min: float | None  # last hour, order → item ticked off


class StaffOnShift(BaseModel):
    id: str
    name: str
    initials: str
    role: str
    online: bool
    last_seen_at: datetime | None
    table_numbers: list[int] = []


class RecentClosure(BaseModel):
    table_number: int | None
    total: float
    payment_method: str
    minutes: float | None  # seated → paid
    rating: int | None
    by: str
    closed_at: datetime


class LiveBoard(BaseModel):
    now: datetime
    today: Totals
    last_week: Totals  # same weekday last week, up to the same time of day
    ticket_target_min: int
    tables_total: int
    tables_busy: int
    tables_waiting_food: int
    open_calls: int
    active_orders: int
    longest_waiting: list[WaitingOrder]
    stations: list[StationLoad]
    hourly: list[SeriesPoint]  # today by hour, with last week's same hour
    latest_closure: RecentClosure | None
    staff: list[StaffOnShift]


class ItemRank(BaseModel):
    menu_item_id: str
    name: str
    quantity: int
    revenue: float
    image_url: str = ""  # the dish photo, for "top dishes"


class Report(BaseModel):
    period: str  # day | week | month | range
    start: date
    end: date  # inclusive
    totals: Totals
    previous: Totals  # the period before (same length)
    series: list[SeriesPoint]
    best_sellers: list[ItemRank]
    worst_sellers: list[ItemRank]  # on the menu now, sold least (0 included)
    heatmap: list[list[int]]  # 7 rows Mon..Sun × 24 hours: orders
    heatmap_from: date
    stations: list[StationLoad]
    by_waiter: list[dict]
