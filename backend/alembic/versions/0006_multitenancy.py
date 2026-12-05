"""multi-tenancy: restaurants, branches, zones, memberships, audit log; existing data → tenant #1

All existing rows become Peshku i Pitë (slug ``peshku-i-pite``), branch "main"; every staff
user gets a membership with their current role. Global unique constraints become per
restaurant, and foreign keys between tenant tables become composite
(restaurant_id, x_id) → (restaurant_id, id), so no row can ever reference another
restaurant's row.

Row counts of every table are compared before and after; any difference aborts the migration
(the whole revision runs in one transaction on Postgres).

Downgrade is lossless while Peshku i Pitë is the only restaurant (role/active changes made
through memberships are copied back to users) and refuses to run otherwise.

Postgres only.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-05
"""

import json
from datetime import datetime, timezone
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0006"
down_revision: Union[str, None] = "0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PESHKU_ID = "00000000-0000-4000-8000-000000000001"
PESHKU_BRANCH_ID = "00000000-0000-4000-8000-000000000002"
PESHKU_BRANDING = {
    "logo_url": "/brand/logo-disc.png",
    "cover_url": "/brand/tiles.jpg",
    "accent": "#E9963F",
    "font": "Outfit",
    "tagline": "Fish and dish!",
    "instagram": "peshkuipite",
    "colors": {
        "cream": "#F3EAD8",
        "paper": "#FFFDF8",
        "ink": "#183A3D",
        "orange": "#E9963F",
        "teal": "#2F8C83",
        "tile": "#2C5491",
    },
}

TENANT_TABLES = [
    "menu_categories",
    "menu_items",
    "tables",
    "orders",
    "order_items",
    "service_requests",
    "feedback",
    "payments",
    "inventory_items",
    "inventory_transactions",
    "menu_item_ingredients",
]
BRANCH_TABLES = ["tables", "orders", "service_requests", "feedback"]
# Tables other tenant tables point at: get UNIQUE (restaurant_id, id)
REFERENCED = ["menu_categories", "menu_items", "tables", "orders", "inventory_items"]
# (table, column, target table) – single FKs that become composite tenant FKs
TENANT_FKS = [
    ("menu_items", "category_id", "menu_categories"),
    ("orders", "table_id", "tables"),
    ("order_items", "order_id", "orders"),
    ("order_items", "menu_item_id", "menu_items"),
    ("service_requests", "table_id", "tables"),
    ("feedback", "table_id", "tables"),
    ("payments", "order_id", "orders"),
    ("inventory_transactions", "inventory_item_id", "inventory_items"),
    ("inventory_transactions", "reference_order_id", "orders"),
    ("menu_item_ingredients", "menu_item_id", "menu_items"),
    ("menu_item_ingredients", "inventory_item_id", "inventory_items"),
]
# (table, column) global uniques that become (restaurant_id, column)
PER_RESTAURANT_UNIQUE = [("menu_categories", "name"), ("tables", "number"), ("inventory_items", "name")]


def _counts(conn) -> dict[str, int]:
    return {t: conn.execute(sa.text(f'SELECT count(*) FROM "{t}"')).scalar() for t in [*TENANT_TABLES, "users"]}


def _say(msg: str) -> None:
    print(f"[0006] {msg}")


def _drop_single_fk(table: str, column: str) -> None:
    for fk in sa.inspect(op.get_bind()).get_foreign_keys(table):
        if fk["constrained_columns"] == [column]:
            op.drop_constraint(fk["name"], table, type_="foreignkey")


def _drop_single_unique(table: str, column: str) -> None:
    insp = sa.inspect(op.get_bind())
    for uc in insp.get_unique_constraints(table):
        if uc["column_names"] == [column]:
            op.drop_constraint(uc["name"], table, type_="unique")
    for ix in insp.get_indexes(table):
        if ix["unique"] and ix["column_names"] == [column]:
            op.drop_index(ix["name"], table_name=table)


def upgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        raise RuntimeError("0006 supports Postgres only")
    before = _counts(conn)
    _say(f"row counts before: {before}")

    # ---- new tables ---------------------------------------------------------
    op.create_table(
        "restaurants",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("slug", sa.String(63), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("plan", sa.String(40), nullable=False),
        sa.Column("trial_ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_demo", sa.Boolean(), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("default_language", sa.String(5), nullable=False),
        sa.Column("branding", sa.JSON(), nullable=False),
        sa.Column("settings", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_restaurants_slug", "restaurants", ["slug"], unique=True)

    op.create_table(
        "branches",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("slug", sa.String(63), nullable=False),
        sa.Column("address", sa.String(300), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("restaurant_id", "slug", name="uq_branches_restaurant_slug"),
        sa.UniqueConstraint("restaurant_id", "id", name="uq_branches_tenant_id"),
    )
    op.create_index("ix_branches_restaurant_id", "branches", ["restaurant_id"])

    op.create_table(
        "zones",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("branch_id", sa.String(36), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.UniqueConstraint("restaurant_id", "id", name="uq_zones_tenant_id"),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "branch_id"], ["branches.restaurant_id", "branches.id"], name="fk_zones_branch_id_tenant"
        ),
    )
    op.create_index("ix_zones_restaurant_id", "zones", ["restaurant_id"])
    op.create_index("ix_zones_branch_id", "zones", ["branch_id"])

    op.create_table(
        "memberships",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("role", sa.String(20), nullable=False),
        sa.Column("branch_ids", sa.JSON(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("restaurant_id", "user_id", name="uq_memberships_restaurant_user"),
    )
    op.create_index("ix_memberships_restaurant_id", "memberships", ["restaurant_id"])
    op.create_index("ix_memberships_user_id", "memberships", ["user_id"])

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("restaurant_id", sa.String(36), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("branch_id", sa.String(36), nullable=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("action", sa.String(60), nullable=False),
        sa.Column("entity", sa.String(60), nullable=False),
        sa.Column("entity_id", sa.String(36), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["restaurant_id", "branch_id"],
            ["branches.restaurant_id", "branches.id"],
            name="fk_audit_logs_branch_id_tenant",
        ),
    )
    op.create_index("ix_audit_logs_restaurant_id", "audit_logs", ["restaurant_id"])
    op.create_index("ix_audit_logs_created_at", "audit_logs", ["created_at"])

    # ---- tenant #1 (only when there is data to own) -------------------------
    has_data = any(before.values())
    if has_data:
        now = datetime.now(timezone.utc)
        conn.execute(
            sa.text(
                "INSERT INTO restaurants (id, name, slug, status, plan, is_demo, timezone, currency, default_language,"
                " branding, settings, created_at, updated_at) VALUES (:id, 'Peshku i Pitë', 'peshku-i-pite', 'active',"
                " 'founding', false, 'Europe/Tirane', 'EUR', 'sq', CAST(:branding AS json), CAST('{}' AS json), :now, :now)"
            ),
            {"id": PESHKU_ID, "branding": json.dumps(PESHKU_BRANDING), "now": now},
        )
        conn.execute(
            sa.text(
                "INSERT INTO branches (id, restaurant_id, name, slug, address, active, created_at)"
                " VALUES (:id, :rid, 'Peshku i Pitë', 'main', '', true, :now)"
            ),
            {"id": PESHKU_BRANCH_ID, "rid": PESHKU_ID, "now": now},
        )
        conn.execute(
            sa.text(
                "INSERT INTO memberships (id, restaurant_id, user_id, role, branch_ids, active, created_at)"
                " SELECT gen_random_uuid()::text, :rid, id, role, CAST('[]' AS json), active, created_at"
                " FROM users WHERE role IN ('admin', 'waiter', 'kitchen')"
            ),
            {"rid": PESHKU_ID},
        )
        _say("created restaurant peshku-i-pite, branch main and staff memberships")

    # ---- tenant columns, backfilled -----------------------------------------
    for t in TENANT_TABLES:
        op.add_column(t, sa.Column("restaurant_id", sa.String(36), nullable=True))
        conn.execute(sa.text(f'UPDATE "{t}" SET restaurant_id = :rid'), {"rid": PESHKU_ID})
        op.alter_column(t, "restaurant_id", nullable=False)
        op.create_foreign_key(f"fk_{t}_restaurant_id", t, "restaurants", ["restaurant_id"], ["id"])
        op.create_index(f"ix_{t}_restaurant_id", t, ["restaurant_id"])
    for t in BRANCH_TABLES:
        op.add_column(t, sa.Column("branch_id", sa.String(36), nullable=True))
        conn.execute(sa.text(f'UPDATE "{t}" SET branch_id = :bid'), {"bid": PESHKU_BRANCH_ID})
        op.alter_column(t, "branch_id", nullable=False)
        op.create_index(f"ix_{t}_branch_id", t, ["branch_id"])
    op.add_column("tables", sa.Column("zone_id", sa.String(36), nullable=True))

    # ---- uniqueness per restaurant ------------------------------------------
    for t, col in PER_RESTAURANT_UNIQUE:
        _drop_single_unique(t, col)
        op.create_unique_constraint(f"uq_{t}_restaurant_{col}", t, ["restaurant_id", col])
    for t in REFERENCED:
        op.create_unique_constraint(f"uq_{t}_tenant_id", t, ["restaurant_id", "id"])

    # ---- references can't cross restaurants ---------------------------------
    for t, col, target in TENANT_FKS:
        _drop_single_fk(t, col)
        op.create_foreign_key(f"fk_{t}_{col}_tenant", t, target, ["restaurant_id", col], ["restaurant_id", "id"])
    for t in BRANCH_TABLES:
        op.create_foreign_key(
            f"fk_{t}_branch_id_tenant", t, "branches", ["restaurant_id", "branch_id"], ["restaurant_id", "id"]
        )
    op.create_foreign_key(
        "fk_tables_zone_id_tenant", "tables", "zones", ["restaurant_id", "zone_id"], ["restaurant_id", "id"]
    )

    # ---- verify -------------------------------------------------------------
    after = _counts(conn)
    if after != before:
        raise RuntimeError(f"Row counts changed during migration: before={before} after={after}")
    staff = conn.execute(sa.text("SELECT count(*) FROM users WHERE role IN ('admin', 'waiter', 'kitchen')")).scalar()
    members = conn.execute(sa.text("SELECT count(*) FROM memberships")).scalar()
    if has_data and staff != members:
        raise RuntimeError(f"{staff} staff users but {members} memberships")
    _say(f"row counts after: {after} (unchanged); memberships: {members}")


def downgrade() -> None:
    conn = op.get_bind()
    restaurants = conn.execute(sa.text("SELECT id FROM restaurants")).scalars().all()
    if len(restaurants) > 1 or (restaurants and restaurants[0] != PESHKU_ID):
        raise RuntimeError(
            "Refusing to downgrade: the database holds restaurants other than Peshku i Pitë, "
            "whose data the single-restaurant schema can't keep apart."
        )
    before = _counts(conn)
    _say(f"row counts before: {before}")

    # Role / deactivation changes made after the upgrade live in memberships – copy them back
    conn.execute(
        sa.text("UPDATE users SET role = m.role, active = m.active FROM memberships m WHERE m.user_id = users.id")
    )

    op.drop_constraint("fk_tables_zone_id_tenant", "tables", type_="foreignkey")
    for t in BRANCH_TABLES:
        op.drop_constraint(f"fk_{t}_branch_id_tenant", t, type_="foreignkey")
    for t, col, target in TENANT_FKS:
        op.drop_constraint(f"fk_{t}_{col}_tenant", t, type_="foreignkey")
        op.create_foreign_key(f"{t}_{col}_fkey", t, target, [col], ["id"])
    for t in REFERENCED:
        op.drop_constraint(f"uq_{t}_tenant_id", t, type_="unique")
    for t, col in PER_RESTAURANT_UNIQUE:
        op.drop_constraint(f"uq_{t}_restaurant_{col}", t, type_="unique")
        op.create_unique_constraint(f"{t}_{col}_key", t, [col])

    op.drop_column("tables", "zone_id")
    for t in BRANCH_TABLES:
        op.drop_index(f"ix_{t}_branch_id", table_name=t)
        op.drop_column(t, "branch_id")
    for t in TENANT_TABLES:
        op.drop_index(f"ix_{t}_restaurant_id", table_name=t)
        op.drop_constraint(f"fk_{t}_restaurant_id", t, type_="foreignkey")
        op.drop_column(t, "restaurant_id")

    op.drop_table("audit_logs")
    op.drop_table("memberships")
    op.drop_table("zones")
    op.drop_table("branches")
    op.drop_index("ix_restaurants_slug", table_name="restaurants")
    op.drop_table("restaurants")

    after = _counts(conn)
    if after != before:
        raise RuntimeError(f"Row counts changed during downgrade: before={before} after={after}")
    _say(f"row counts after: {after} (unchanged)")
