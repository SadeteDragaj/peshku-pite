"""Staff user. Each belongs to exactly one tenant; platform super-admins belong to none."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.tenancy import TenantScoped


class User(TenantScoped, Base):
    """A staff member of one tenant (``tenant_id`` + ``role``), or a platform super-admin
    (``is_superadmin``, ``tenant_id`` NULL – only created inside ``system_scope()``).

    Email is unique across the platform, so signing in needs no restaurant.
    """

    __tablename__ = "users"
    __tenant_optional__ = True

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True, nullable=False)
    hashed_password: Mapped[str] = mapped_column(String, nullable=False)
    # owner | manager | waiter | kitchen (app.core.security.Role); "" for super-admins
    role: Mapped[str] = mapped_column(String(20), default="waiter", nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    # Tablio platform operator: lists tenants and switches them on/off, belongs to none
    is_superadmin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Removed staff are deactivated, not deleted, so their sales history stays intact
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Last authenticated request (updated at most once a minute) – "staff on shift"
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
