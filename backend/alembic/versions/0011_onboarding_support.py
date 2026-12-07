"""onboarding & super-admin: go-live date, support access sessions

Additive only – nothing existing is changed or removed:

* ``restaurants.live_at`` (nullable) – when guests could start ordering. Every restaurant that
  already exists is live, so it is filled with its ``created_at``; self sign-ups get NULL
  until the owner presses "Go live" at the end of onboarding.
* ``support_sessions`` – a super-admin's time-limited, audited access to one restaurant.

Downgrade drops them again (the go-live dates and the support history are lost).

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-06
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0011"
down_revision: Union[str, None] = "0010"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    with op.batch_alter_table("restaurants") as b:
        b.add_column(sa.Column("live_at", TS, nullable=True))
    op.execute("UPDATE restaurants SET live_at = created_at WHERE live_at IS NULL")

    op.create_table(
        "support_sessions",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("admin_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reason", sa.String(300), nullable=False),
        sa.Column("started_at", TS, nullable=False),
        sa.Column("expires_at", TS, nullable=False),
        sa.Column("ended_at", TS, nullable=True),
        sa.Column("ended_by", sa.String(36), nullable=True),
        sa.Column("owners_notified", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    for col in ("restaurant_id", "admin_id", "expires_at"):
        op.create_index(f"ix_support_sessions_{col}", "support_sessions", [col])


def downgrade() -> None:
    op.drop_table("support_sessions")
    with op.batch_alter_table("restaurants") as b:
        b.drop_column("live_at")
