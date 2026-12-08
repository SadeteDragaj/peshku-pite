"""party size: how many guests sat at a table (additive)

``tables.party_size`` – set by the waiter when seating guests, cleared when the table is cleared
or closed. Nullable: unknown when guests start on the tablet. Nothing else changes.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-08
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0013"
down_revision: Union[str, None] = "0012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("tables", sa.Column("party_size", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("tables", "party_size")
