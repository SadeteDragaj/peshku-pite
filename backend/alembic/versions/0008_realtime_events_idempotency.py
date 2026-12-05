"""real-time event log and idempotent orders

* ``events`` – the outbox every live update is sent from, numbered per restaurant
  (``restaurants.event_seq``), so screens that reconnect get exactly what they missed.
* ``restaurants.event_seq`` – the last number handed out (0 for every existing restaurant).
* ``orders.client_request_id`` + UNIQUE (restaurant_id, client_request_id) – the
  ``Idempotency-Key`` of the request that created the order; existing orders keep NULL
  (NULLs never collide).

Purely additive: no existing row is changed. Downgrade drops the event log (operational
data, pruned after 48 h anyway) and the idempotency keys of orders placed since.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-05
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0008"
down_revision: Union[str, None] = "0007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("restaurants", sa.Column("event_seq", sa.BigInteger(), nullable=False, server_default="0"))

    op.add_column("orders", sa.Column("client_request_id", sa.String(64), nullable=True))
    op.create_unique_constraint("uq_orders_restaurant_client_request", "orders", ["restaurant_id", "client_request_id"])

    op.create_table(
        "events",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("seq", sa.BigInteger(), nullable=False),
        sa.Column("branch_id", sa.String(36), nullable=True),
        sa.Column("table_id", sa.String(36), nullable=True),
        sa.Column("type", sa.String(60), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "branch_id"],
            ["branches.restaurant_id", "branches.id"],
            name="fk_events_branch_id_tenant",
        ),
        sa.UniqueConstraint("restaurant_id", "seq", name="uq_events_restaurant_seq"),
    )
    op.create_index("ix_events_restaurant_id", "events", ["restaurant_id"])
    op.create_index("ix_events_created_at", "events", ["created_at"])


def downgrade() -> None:
    op.drop_table("events")
    op.drop_constraint("uq_orders_restaurant_client_request", "orders", type_="unique")
    op.drop_column("orders", "client_request_id")
    op.drop_column("restaurants", "event_seq")
