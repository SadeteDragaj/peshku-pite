"""roles (owner/manager), platform super-admins, devices, invites, pause ordering

* Membership role ``admin`` becomes ``owner`` (the person who ran the restaurant so far).
* ``users.is_superadmin`` – Tablio platform operators.
* ``devices`` – kitchen displays / table tablets paired with a one-time code.
* ``invites`` – links to join a restaurant.
* ``branches.ordering_paused``, ``tables.ordering_paused``.

Nothing is dropped or rewritten except the role name. Downgrade turns owner and manager back
into ``admin`` (the old app knew no difference) and drops the new tables/columns (devices and
open invites are lost: tablets paired with a code must be paired again).

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-05
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0007"
down_revision: Union[str, None] = "0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("is_superadmin", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("branches", sa.Column("ordering_paused", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("tables", sa.Column("ordering_paused", sa.Boolean(), nullable=False, server_default=sa.false()))
    # Match the models (defaults live in Python); existing rows already got false
    for table, column in (("users", "is_superadmin"), ("branches", "ordering_paused"), ("tables", "ordering_paused")):
        op.alter_column(table, column, server_default=None)

    op.execute("UPDATE memberships SET role = 'owner' WHERE role = 'admin'")

    op.create_table(
        "invites",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("role", sa.String(20), nullable=False),
        sa.Column("branch_ids", sa.JSON(), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("invited_by", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_invites_restaurant_id", "invites", ["restaurant_id"])
    op.create_index("ix_invites_token_hash", "invites", ["token_hash"], unique=True)

    op.create_table(
        "devices",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("branch_id", sa.String(36), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("table_id", sa.String(36), nullable=True),
        sa.Column("pairing_code_hash", sa.String(64), nullable=True),
        sa.Column("pairing_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("paired_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "table_id"],
            ["tables.restaurant_id", "tables.id"],
            name="fk_devices_table_id_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "branch_id"],
            ["branches.restaurant_id", "branches.id"],
            name="fk_devices_branch_id_tenant",
        ),
    )
    op.create_index("ix_devices_restaurant_id", "devices", ["restaurant_id"])
    op.create_index("ix_devices_branch_id", "devices", ["branch_id"])
    op.create_index("ix_devices_pairing_code_hash", "devices", ["pairing_code_hash"], unique=True)


def downgrade() -> None:
    op.drop_table("devices")
    op.drop_table("invites")
    op.execute("UPDATE memberships SET role = 'admin' WHERE role IN ('owner', 'manager')")
    op.drop_column("tables", "ordering_paused")
    op.drop_column("branches", "ordering_paused")
    op.drop_column("users", "is_superadmin")
