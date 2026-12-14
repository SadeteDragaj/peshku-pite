"""Restaurant table ORM model."""

import secrets
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.tenancy import TenantScoped, tenant_table_args


def new_device_key() -> str:
    return secrets.token_urlsafe(16)


def new_session_id() -> str:
    return str(uuid.uuid4())


class Table(TenantScoped, Base):
    __tablename__ = "tables"
    # The number doubles as the table code in guest URLs: /{slug}/t/{number}
    __table_args__ = tenant_table_args(
        "tables",
        UniqueConstraint("tenant_id", "number", name="uq_tables_tenant_number"),
        refs={"zone_id": "zones"},
        referenced=True,
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    zone_id: Mapped[str | None] = mapped_column(String(36), nullable=True, default=None)
    seats: Mapped[int] = mapped_column(Integer, default=4)
    occupied: Mapped[bool] = mapped_column(Boolean, default=False)
    # Guests seated now (the waiter says when seating); None = not known
    party_size: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None)
    assigned_waiter_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id"), nullable=True, default=None
    )
    # Secret the table's tablet sends as X-Table-Key; rotate it to retire a device.
    device_key: Mapped[str] = mapped_column(String(64), default=new_device_key, nullable=False)
    # The current guest "tab". Staff start a new session when the table is cleared.
    session_id: Mapped[str] = mapped_column(String(36), default=new_session_id, nullable=False)
    # Guests at this table can't send new orders while paused
    ordering_paused: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Last time a guest at this table had something in the basket ("ordering" on the waiter map)
    guest_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Hotels only (app.services.stays): the stay now in this room, and wrong last names typed
    guest_last_name: Mapped[str | None] = mapped_column(String(80), nullable=True, default=None)
    checkout_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verify_failures: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    verify_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
