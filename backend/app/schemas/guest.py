"""Schemas for the guest (table tablet) API."""

from datetime import datetime

from pydantic import BaseModel, Field

from app.models.service import RequestKind
from app.schemas.menu import MenuItemRead
from app.schemas.order import OrderRead


class GuestCategory(BaseModel):
    id: str
    name: str
    name_en: str = ""
    sort_order: int
    available_from: str | None = None  # hotels: served between these local times, "HH:MM"
    available_to: str | None = None
    items: list[MenuItemRead] = []

    model_config = {"from_attributes": True}


class GuestTable(BaseModel):
    id: str
    number: int
    seats: int
    session_id: str
    ordering_paused: bool = False


class StayVerify(BaseModel):
    last_name: str = Field(min_length=1, max_length=80)


class GuestStay(BaseModel):
    room_number: int
    guest_last_name: str
    checkout_at: datetime
    stay_token: str  # send as X-Stay-Token (and ?stay= on the WebSocket)
    delivery_lead_min: int  # an order can be scheduled from this many minutes ahead


class GuestTab(BaseModel):
    """Everything the tablet needs to show order status and the running bill."""

    table_number: int
    session_id: str
    orders: list[OrderRead]
    total: float
    due: float  # still on the bill: hotel orders paid on delivery are in the total but not here


class ServiceRequestCreate(BaseModel):
    kind: RequestKind
    payment_method: str = Field(default="", pattern="^(|cash|card)$")


class ServiceRequestRead(BaseModel):
    id: str
    table_id: str
    table_number: int | None = None
    kind: str
    payment_method: str
    status: str
    created_at: datetime
    acknowledged_by: str | None = None
    acknowledged_at: datetime | None = None

    model_config = {"from_attributes": True}


class GuestActivity(BaseModel):
    """The tablet's basket: how many items are in it (0 = emptied)."""

    basket: int = Field(ge=0, le=500)


class FeedbackCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    tags: list[str] = Field(default=[], max_length=10)
    comment: str = Field(default="", max_length=1000)
