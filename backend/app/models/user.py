"""User ORM model with role-based access."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class User(Base):
    """A person. Global across restaurants; what they may do is in their Membership."""

    __tablename__ = "users"

    # Set per request by get_current_user (not a column): the caller's membership in the
    # restaurant the request is bound to.
    membership = None

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True, nullable=False)
    hashed_password: Mapped[str] = mapped_column(String, nullable=False)
    role: Mapped[str] = mapped_column(
        String(20), default="customer", nullable=False
    )  # legacy, pre-tenancy role; authority now comes from Membership.role
    full_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    # Tablio platform operator (super-admin): sees every restaurant, belongs to none
    is_superadmin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Removed staff are deactivated, not deleted, so their sales history stays intact
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
