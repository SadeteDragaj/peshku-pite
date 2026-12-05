"""catch up: tables that existed only via create_all (inventory, payments, table waiter)

Until now the app created these at startup with ``Base.metadata.create_all``, so a database
built by ``alembic upgrade`` lacked them. Each step is skipped when the object already exists,
so this is safe both on create_all-built databases (stamped at 0004) and on migrated ones.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-05
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0005"
down_revision: Union[str, None] = "0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    existing = set(insp.get_table_names())

    if "assigned_waiter_id" not in {c["name"] for c in insp.get_columns("tables")}:
        op.add_column(
            "tables", sa.Column("assigned_waiter_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True)
        )

    if "inventory_items" not in existing:
        op.create_table(
            "inventory_items",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("name", sa.String(200), nullable=False, unique=True),
            sa.Column("unit", sa.String(30), nullable=False),
            sa.Column("quantity_on_hand", sa.Float(), nullable=False),
            sa.Column("low_stock_threshold", sa.Float(), nullable=False),
            sa.Column("cost_per_unit", sa.Float(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
    if "menu_item_ingredients" not in existing:
        op.create_table(
            "menu_item_ingredients",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("menu_item_id", sa.String(36), sa.ForeignKey("menu_items.id"), nullable=False, index=True),
            sa.Column(
                "inventory_item_id", sa.String(36), sa.ForeignKey("inventory_items.id"), nullable=False, index=True
            ),
            sa.Column("quantity_needed", sa.Float(), nullable=False),
        )
    if "inventory_transactions" not in existing:
        op.create_table(
            "inventory_transactions",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column(
                "inventory_item_id", sa.String(36), sa.ForeignKey("inventory_items.id"), nullable=False, index=True
            ),
            sa.Column("transaction_type", sa.String(30), nullable=False),
            sa.Column("quantity_change", sa.Float(), nullable=False),
            sa.Column("notes", sa.Text(), nullable=False),
            sa.Column("reference_order_id", sa.String(36), sa.ForeignKey("orders.id"), nullable=True),
            sa.Column("created_by", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
    if "payments" not in existing:
        op.create_table(
            "payments",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("order_id", sa.String(36), sa.ForeignKey("orders.id"), nullable=False, index=True),
            sa.Column("stripe_payment_intent_id", sa.String(255), nullable=False, unique=True),
            sa.Column("amount", sa.Float(), nullable=False),
            sa.Column("currency", sa.String(3), nullable=False),
            sa.Column("status", sa.String(30), nullable=False),
            sa.Column("stripe_client_secret", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    # Deliberately a no-op: these tables hold data on databases that had them before this
    # revision (create_all), and dropping them would lose it.
    pass
