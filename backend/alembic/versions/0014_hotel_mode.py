"""hotel mode: guest stays, scheduled orders, menu hours (additive)

A hotel is a tenant with ``settings.venue = "hotel"``; its rooms are ``tables`` rows. Restaurants
never use these columns: every one is nullable or has a default, so existing rows don't change.

* ``tables``: ``guest_last_name`` / ``checkout_at`` – the stay now in the room;
  ``verify_failures`` / ``verify_locked_until`` – wrong last names typed at the room's QR code
* ``orders``: ``deliver_at`` – scheduled delivery (NULL = as soon as possible);
  ``payment_method`` – room | card | door ("" = not asked, every restaurant order)
* ``menu_categories``: ``available_from`` / ``available_to`` – local "HH:MM" (NULL = all day)

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-14
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0014"
down_revision: Union[str, None] = "0013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("tables", sa.Column("guest_last_name", sa.String(80), nullable=True))
    op.add_column("tables", sa.Column("checkout_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tables", sa.Column("verify_failures", sa.Integer(), server_default="0", nullable=False))
    op.add_column("tables", sa.Column("verify_locked_until", sa.DateTime(timezone=True), nullable=True))
    op.add_column("orders", sa.Column("deliver_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("orders", sa.Column("payment_method", sa.String(10), server_default="", nullable=False))
    op.add_column("menu_categories", sa.Column("available_from", sa.String(5), nullable=True))
    op.add_column("menu_categories", sa.Column("available_to", sa.String(5), nullable=True))


def downgrade() -> None:
    op.drop_column("menu_categories", "available_to")
    op.drop_column("menu_categories", "available_from")
    op.drop_column("orders", "payment_method")
    op.drop_column("orders", "deliver_at")
    op.drop_column("tables", "verify_locked_until")
    op.drop_column("tables", "verify_failures")
    op.drop_column("tables", "checkout_at")
    op.drop_column("tables", "guest_last_name")
