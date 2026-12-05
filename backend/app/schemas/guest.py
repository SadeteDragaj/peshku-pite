"""Schemas for the guest (table tablet) API."""

from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from app.models.service import RequestKind
from app.schemas.menu import MenuItemRead
from app.schemas.order import OrderRead
from app.services.theme import theme as theme_of


class GuestCategory(BaseModel):
    id: str
    name: str
    name_en: str = ""
    sort_order: int
    items: list[MenuItemRead] = []

    model_config = {"from_attributes": True}


class GuestTable(BaseModel):
    id: str
    number: int
    seats: int
    session_id: str
    ordering_paused: bool = False


class GuestTab(BaseModel):
    """Everything the tablet needs to show order status and the running bill."""

    table_number: int
    session_id: str
    orders: list[OrderRead]
    total: float


class ServiceRequestCreate(BaseModel):
    kind: RequestKind
    payment_method: str = Field(default="", pattern="^(|cash|card)$")


class ServiceRequestRead(BaseModel):
    id: str
    table_id: str
    branch_id: str | None = None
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


class GuestRestaurant(BaseModel):
    """Public restaurant info for the guest app (no internal settings)."""

    name: str
    slug: str
    status: str
    default_language: str
    currency: str
    branding: dict
    # Ready-to-apply theme: accent, contrast-safe text colour, tint, heading font (CSS variables)
    theme: dict = {}

    model_config = {"from_attributes": True}

    @model_validator(mode="after")
    def _display_name(self) -> "GuestRestaurant":
        self.theme = theme_of(self.branding)
        # The name guests see: the owner's display name from branding, else the account name
        shown = (self.branding or {}).get("display_name")
        if isinstance(shown, str) and shown.strip():
            self.name = shown.strip()
        return self
