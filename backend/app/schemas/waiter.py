"""Pydantic schemas for the waiter dashboard."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.order import OrderRead


# ---------------------------------------------------------------------------
# Table overview
# ---------------------------------------------------------------------------
class TableOverview(BaseModel):
    id: str
    number: int
    seats: int
    occupied: bool
    assigned_waiter_id: str | None = None
    assigned_waiter_name: str = ""
    active_orders: list[OrderRead] = []
    total_pending: float = 0.0

    model_config = {"from_attributes": True}


class WaiterBrief(BaseModel):
    id: str
    name: str


# ---------------------------------------------------------------------------
# Transfer table
# ---------------------------------------------------------------------------
class TransferTableRequest(BaseModel):
    target_waiter_id: str


# ---------------------------------------------------------------------------
# Split bill
# ---------------------------------------------------------------------------
class SplitBillRequest(BaseModel):
    """Split an order's items into N groups → creates N new sub-orders."""
    splits: list[list[str]] = Field(
        ...,
        min_length=2,
        description="List of groups, each group is a list of order_item_ids",
    )


class SplitBillResponse(BaseModel):
    original_order_id: str
    new_orders: list[OrderRead]


# ---------------------------------------------------------------------------
# Close order
# ---------------------------------------------------------------------------
class CloseOrderRequest(BaseModel):
    void: bool = Field(default=False, description="True = void instead of marking served")


class CloseOrderResponse(BaseModel):
    order_id: str
    new_status: str
    table_freed: bool


class WaiterDaySummary(BaseModel):
    """One waiter's own day – what a waiter may see of the reports."""

    day: date
    revenue: float
    orders: int
    items_sold: int
    tabs: int
    served: int
    table_numbers: list[int]
    by_hour: dict[int, float]
    # Guest calls I took today and how long, on average, they waited for me (seconds)
    responses: int = 0
    avg_response_s: float | None = None


# ---------------------------------------------------------------------------
# Live floor (Phase 5)
# ---------------------------------------------------------------------------
class FloorRequest(BaseModel):
    id: str
    kind: str  # waiter | water | bill
    payment_method: str = ""
    created_at: datetime
    acknowledged_by: str | None = None
    acknowledged_name: str = ""
    acknowledged_at: datetime | None = None


class FloorTable(BaseModel):
    id: str
    number: int
    seats: int
    # Guests seated now, when the waiter gave the number
    guests: int | None = None
    zone_id: str | None = None
    zone_name: str = ""
    waiter_id: str | None = None
    waiter_name: str = ""
    waiter_initials: str = ""
    # free | seated | ordering | waiting | ready | bill | calling (app.services.floor)
    state: str
    since: datetime | None = None
    seated_at: datetime | None = None
    total: float = 0.0
    orders: list[OrderRead] = []
    requests: list[FloorRequest] = []
    ordering_paused: bool = False
    rating: int | None = None


class SeatRequest(BaseModel):
    guests: int | None = Field(default=None, ge=1, le=99)


class MoveTableRequest(BaseModel):
    to_table_id: str


class MoveTableResponse(BaseModel):
    from_table_id: str
    to_table_id: str
    merged: bool  # the other table already had guests: the tabs are now one
    orders_moved: int


class CloseTableRequest(BaseModel):
    payment_method: Literal["cash", "card", ""] = ""


class CloseTableResponse(BaseModel):
    table_id: str
    total: float
    payment_method: str
    session_id: str
