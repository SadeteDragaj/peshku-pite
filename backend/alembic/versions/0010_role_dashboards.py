"""role dashboards: kitchen progress, pick-ups, acknowledgements, modifiers, closed tabs

Additive only – every new column is nullable or has a default, nothing existing is changed:

* ``orders.preparing_at / ready_at / served_at`` – when each status was reached (ticket times).
* ``orders.picked_up_by / picked_up_at`` – a waiter took a ready order.
* ``order_items.done_at`` – item ticked off on the kitchen display.
* ``service_requests.acknowledged_by / acknowledged_at`` – a waiter took a guest call.
* ``menu_items.option_groups`` (``[]``) and ``menu_items.sold_out_at``.
* ``memberships.last_seen_at`` – staff on shift.
* ``tables.guest_active_at`` – a guest has something in the basket ("ordering").
* ``tab_closures`` – a table's tab was paid and closed (amount, cash / card, who).

Downgrade drops them again (what was recorded in them is lost).

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-05
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0010"
down_revision: Union[str, None] = "0009"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    with op.batch_alter_table("orders") as b:
        b.add_column(sa.Column("preparing_at", TS, nullable=True))
        b.add_column(sa.Column("ready_at", TS, nullable=True))
        b.add_column(sa.Column("served_at", TS, nullable=True))
        b.add_column(sa.Column("picked_up_by", sa.String(36), nullable=True))
        b.add_column(sa.Column("picked_up_at", TS, nullable=True))
    with op.batch_alter_table("order_items") as b:
        b.add_column(sa.Column("done_at", TS, nullable=True))
    with op.batch_alter_table("service_requests") as b:
        b.add_column(sa.Column("acknowledged_by", sa.String(36), nullable=True))
        b.add_column(sa.Column("acknowledged_at", TS, nullable=True))
    with op.batch_alter_table("menu_items") as b:
        b.add_column(sa.Column("option_groups", sa.JSON(), nullable=False, server_default="[]"))
        b.add_column(sa.Column("sold_out_at", TS, nullable=True))
    with op.batch_alter_table("memberships") as b:
        b.add_column(sa.Column("last_seen_at", TS, nullable=True))
    with op.batch_alter_table("tables") as b:
        b.add_column(sa.Column("guest_active_at", TS, nullable=True))

    op.create_table(
        "tab_closures",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("branch_id", sa.String(36), nullable=False),
        sa.Column("table_id", sa.String(36), nullable=False),
        sa.Column("session_id", sa.String(36), nullable=False),
        sa.Column("total", sa.Float(), nullable=False),
        sa.Column("payment_method", sa.String(10), nullable=False, server_default=""),
        sa.Column("seated_at", TS, nullable=True),
        sa.Column("closed_by", sa.String(36), nullable=True),
        sa.Column("closed_at", TS, nullable=False),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "table_id"], ["tables.restaurant_id", "tables.id"], name="fk_tab_closures_table_id_tenant"
        ),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "branch_id"],
            ["branches.restaurant_id", "branches.id"],
            name="fk_tab_closures_branch_id_tenant",
        ),
    )
    for col in ("restaurant_id", "branch_id", "table_id", "closed_at"):
        op.create_index(f"ix_tab_closures_{col}", "tab_closures", [col])


def downgrade() -> None:
    op.drop_table("tab_closures")
    with op.batch_alter_table("tables") as b:
        b.drop_column("guest_active_at")
    with op.batch_alter_table("memberships") as b:
        b.drop_column("last_seen_at")
    with op.batch_alter_table("menu_items") as b:
        b.drop_column("sold_out_at")
        b.drop_column("option_groups")
    with op.batch_alter_table("service_requests") as b:
        b.drop_column("acknowledged_at")
        b.drop_column("acknowledged_by")
    with op.batch_alter_table("order_items") as b:
        b.drop_column("done_at")
    with op.batch_alter_table("orders") as b:
        b.drop_column("picked_up_at")
        b.drop_column("picked_up_by")
        b.drop_column("served_at")
        b.drop_column("ready_at")
        b.drop_column("preparing_at")
