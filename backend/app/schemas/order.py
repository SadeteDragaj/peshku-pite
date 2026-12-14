"""Pydantic schemas for orders."""

from datetime import datetime

from pydantic import AwareDatetime, BaseModel, Field

from app.models.order import OrderStatus, PaymentMethod


# ---------------------------------------------------------------------------
# OrderItem
# ---------------------------------------------------------------------------
class OrderItemCreate(BaseModel):
    menu_item_id: str
    quantity: int = Field(default=1, ge=1, le=50)
    size: str = ""
    addon_ids: list[str] = []
    # Options from the item's option groups (modifiers), e.g. ["side-fries", "sauce-tzatziki"]
    option_ids: list[str] = Field(default=[], max_length=60)
    special_instructions: str = Field(default="", max_length=300)


class OrderItemAddon(BaseModel):
    id: str
    name: str
    price: float
    group: str = ""  # option group name for modifiers ("Garnitura"); "" for plain add-ons


class OrderItemRead(BaseModel):
    id: str
    menu_item_id: str
    name: str = ""
    station: str = "kitchen"
    size: str = ""
    addons: list[OrderItemAddon] = []
    quantity: int
    unit_price: float
    subtotal: float
    special_instructions: str
    done_at: datetime | None = None

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Order
# ---------------------------------------------------------------------------
class OrderCreate(BaseModel):
    table_id: str
    notes: str = ""
    items: list[OrderItemCreate] = Field(min_length=1)
    # Hotels only: None = as soon as possible; None = on the room's bill (guests must choose)
    deliver_at: AwareDatetime | None = None
    payment_method: PaymentMethod | None = None


class OrderStatusUpdate(BaseModel):
    status: OrderStatus


class OrderRead(BaseModel):
    id: str
    table_id: str
    table_number: int | None = None
    session_id: str = ""
    status: str
    notes: str
    created_at: datetime
    updated_at: datetime
    preparing_at: datetime | None = None
    ready_at: datetime | None = None
    served_at: datetime | None = None
    picked_up_by: str | None = None
    picked_up_at: datetime | None = None
    waiter_id: str | None = None
    deliver_at: datetime | None = None
    payment_method: str = ""
    # When the kitchen's clock starts (created_at, unless the order is scheduled)
    start_at: datetime
    items: list[OrderItemRead] = []

    model_config = {"from_attributes": True}
