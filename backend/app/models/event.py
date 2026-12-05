"""Real-time event log (outbox).

Every event staff screens and tablets receive is first written here, in the same transaction
as the change it describes, with a per-restaurant sequence number (``Restaurant.event_seq``,
incremented under the restaurant row lock, so sequence order = commit order and there are no
gaps). The publisher (``app.api.ws``) fans events out in that order; a client that reconnects
sends the last ``seq`` it saw and gets everything after it replayed.

Rows are operational data: they are pruned after ``EVENT_RETENTION_HOURS``.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, BigInteger, DateTime, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.tenancy import TenantScoped, tenant_table_args


class Event(TenantScoped, Base):
    __tablename__ = "events"
    __table_args__ = tenant_table_args(
        "events",
        UniqueConstraint("restaurant_id", "seq", name="uq_events_restaurant_seq"),
        refs={"branch_id": "branches"},
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Routing: which branch / table the event concerns (None = the whole restaurant)
    branch_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    table_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    type: Mapped[str] = mapped_column(String(60), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False, index=True
    )
