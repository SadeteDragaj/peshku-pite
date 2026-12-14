"""Order and OrderItem ORM models."""

import uuid
from datetime import datetime, timedelta, timezone
from enum import StrEnum
from typing import TYPE_CHECKING

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.db.tenancy import TenantScoped, tenant_table_args

if TYPE_CHECKING:
    from app.models.table import Table


class OrderStatus(StrEnum):
    PENDING = "pending"
    PREPARING = "preparing"
    READY = "ready"
    SERVED = "served"
    VOIDED = "voided"


class PaymentMethod(StrEnum):
    """How a hotel guest pays for an order ("" = not asked: goes on the bill, like in a restaurant)."""

    ROOM = "room"  # on the room's bill, settled at check-out
    CARD = "card"  # card terminal, when it is delivered
    DOOR = "door"  # cash, when it is delivered


PAID_ON_DELIVERY = (PaymentMethod.CARD, PaymentMethod.DOOR)  # never on the room's bill

# A scheduled order reaches the kitchen this long before its delivery time; also the earliest a
# guest may schedule one
DELIVERY_LEAD = timedelta(minutes=30)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)  # SQLite (tests) hands back naive UTC


class Order(TenantScoped, Base):
    __tablename__ = "orders"
    __table_args__ = tenant_table_args(
        "orders",
        # A retried request (lost response, offline queue, double tap) never makes a second order
        UniqueConstraint("tenant_id", "client_request_id", name="uq_orders_tenant_client_request"),
        refs={"table_id": "tables"},
        referenced=True,
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    table_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    # Which guest tab this order belongs to (copied from Table.session_id at order time)
    session_id: Mapped[str] = mapped_column(String(36), default="", nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(30), default=OrderStatus.PENDING, nullable=False)
    # Waiter responsible for the table when the order was placed (for per-waiter sales)
    waiter_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Idempotency-Key the client sent with the order (None for orders made before Phase 3)
    client_request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # When the order reached each status (None for orders made before Phase 5, or not reached)
    preparing_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ready_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    served_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # A waiter said "I've got it, bringing it" for a ready order (seen by the other waiters)
    picked_up_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    picked_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Hotels only: scheduled delivery (None = as soon as possible) and room | card | door
    deliver_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payment_method: Mapped[str] = mapped_column(String(10), default="", server_default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan", lazy="selectin"
    )
    table: Mapped["Table"] = relationship(lazy="selectin")

    @property
    def start_at(self) -> datetime:
        """When the kitchen's clock starts: when it was ordered or, for a scheduled order,
        DELIVERY_LEAD before its delivery (earlier if the kitchen began earlier)."""
        if self.deliver_at is None:
            return self.created_at
        start = _aware(self.deliver_at) - DELIVERY_LEAD
        if self.preparing_at is not None:
            start = min(start, _aware(self.preparing_at))
        return max(start, _aware(self.created_at))

    @property
    def table_number(self) -> int | None:
        return self.table.number if self.table is not None else None


class OrderItem(TenantScoped, Base):
    __tablename__ = "order_items"
    __table_args__ = tenant_table_args("order_items", refs={"order_id": "orders", "menu_item_id": "menu_items"})

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    order_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    menu_item_id: Mapped[str] = mapped_column(String(36), nullable=False)
    # Snapshots so tickets and bills stay correct if the menu changes later
    name: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    station: Mapped[str] = mapped_column(String(20), default="kitchen", nullable=False)
    size: Mapped[str] = mapped_column(String(8), default="", nullable=False)
    addons: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    unit_price: Mapped[float] = mapped_column(Float, nullable=False)
    subtotal: Mapped[float] = mapped_column(Float, nullable=False)
    special_instructions: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Ticked off on the kitchen display (item-level progress); None = still to do
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    order: Mapped["Order"] = relationship(back_populates="items")
