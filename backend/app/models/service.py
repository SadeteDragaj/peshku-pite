"""Guest service requests (call waiter, water, bill) and post-meal feedback."""

import uuid
from datetime import datetime, timezone
from enum import StrEnum

from sqlalchemy import JSON, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.db.tenancy import BranchScoped, TenantScoped, tenant_table_args
from app.models.table import Table


class RequestKind(StrEnum):
    WAITER = "waiter"
    WATER = "water"
    BILL = "bill"


class RequestStatus(StrEnum):
    OPEN = "open"
    DONE = "done"
    CANCELLED = "cancelled"


def _now() -> datetime:
    return datetime.now(timezone.utc)


class ServiceRequest(TenantScoped, BranchScoped, Base):
    __tablename__ = "service_requests"
    __table_args__ = tenant_table_args("service_requests", refs={"table_id": "tables"}, branch=True)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    table_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    payment_method: Mapped[str] = mapped_column(String(10), default="", nullable=False)  # cash | card
    status: Mapped[str] = mapped_column(String(20), default=RequestStatus.OPEN, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # A waiter took it ("on my way"); every waiter sees who
    acknowledged_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    table: Mapped[Table] = relationship(lazy="selectin")

    @property
    def table_number(self) -> int | None:
        return self.table.number if self.table is not None else None


class Feedback(TenantScoped, BranchScoped, Base):
    __tablename__ = "feedback"
    __table_args__ = tenant_table_args("feedback", refs={"table_id": "tables"}, branch=True)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    table_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    tags: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    comment: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class TabClosure(TenantScoped, BranchScoped, Base):
    """A table's tab was paid and closed: how much, how, by whom. One row per closed tab."""

    __tablename__ = "tab_closures"
    __table_args__ = tenant_table_args("tab_closures", refs={"table_id": "tables"}, branch=True)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    table_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(36), nullable=False)
    total: Mapped[float] = mapped_column(Float, nullable=False)
    payment_method: Mapped[str] = mapped_column(String(10), default="", nullable=False)  # cash | card | ""
    seated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    closed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False, index=True)

    table: Mapped[Table] = relationship(lazy="selectin")
