"""Migrations against a real Postgres (skipped unless TEST_POSTGRES_URL is set).

    TEST_POSTGRES_URL=postgresql+asyncpg://postgres:postgres@localhost:55432/mig pytest app/tests/test_migrations.py

The database at that URL is wiped.
"""

import asyncio
import os

import pytest
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy.ext.asyncio import create_async_engine

from alembic import command
from app.core.config import settings
from app.db.base import Base

URL = os.environ.get("TEST_POSTGRES_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_POSTGRES_URL not set")

PESHKU = "00000000-0000-4000-8000-000000000001"
TABLES = [
    "users", "menu_categories", "menu_items", "tables", "orders", "order_items", "service_requests", "feedback",
    "inventory_items", "inventory_transactions", "menu_item_ingredients", "payments",
]  # fmt: skip


def _run(fn):
    async def go():
        engine = create_async_engine(URL)
        try:
            async with engine.begin() as conn:
                return await conn.run_sync(fn)
        finally:
            await engine.dispose()

    return asyncio.run(go())


def _script(sql: str):
    def run(conn):
        for statement in filter(str.strip, sql.split(";")):
            conn.execute(sa.text(statement))

    return run


def _alembic(monkeypatch, *args):
    monkeypatch.setattr(settings, "DATABASE_URL", URL)
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "..", "alembic"))
    getattr(command, args[0])(cfg, *args[1:])


def _counts(conn):
    return {t: conn.execute(sa.text(f'SELECT count(*) FROM "{t}"')).scalar() for t in TABLES}


def _schema(conn):
    insp = sa.inspect(conn)
    out = {}
    for t in sorted(insp.get_table_names()):
        out[t] = (
            sorted((c["name"], str(c["type"]), c["nullable"]) for c in insp.get_columns(t)),
            sorted(tuple(u["column_names"]) for u in insp.get_unique_constraints(t)),
            sorted((tuple(f["constrained_columns"]), f["referred_table"]) for f in insp.get_foreign_keys(t)),
        )
    return out


PRE_TENANCY_DATA = """
INSERT INTO users (id, email, hashed_password, role, full_name, active, created_at) VALUES
  ('u-admin', 'admin@example.com', 'x', 'admin', 'Menaxheri', true, now()),
  ('u-waiter', 'kamarieri@example.com', 'x', 'waiter', 'Kamarieri', true, now()),
  ('u-gone', 'ish@example.com', 'x', 'waiter', 'Ish', false, now()),
  ('u-kitchen', 'kuzhina@example.com', 'x', 'kitchen', 'Kuzhina', true, now()),
  ('u-cust', 'guest@example.com', 'x', 'customer', '', true, now());
INSERT INTO menu_categories (id, name, name_en, description, sort_order, created_at) VALUES
  ('c-fish', 'Peshku', 'Fish', '', 0, now()), ('c-drinks', 'Pije', 'Drinks', '', 1, now());
INSERT INTO menu_items (id, category_id, name, name_en, description, description_en, price, image_url, available,
  sort_order, is_popular, is_signature, is_alcoholic, station, sizes, addons, created_at) VALUES
  ('m-solo', 'c-fish', 'Pjata Solo', '', '', '', 4.99, '', true, 0, true, false, false, 'kitchen', '[]', '[]', now()),
  ('m-sard', 'c-fish', 'Sardele', '', '', '', 4.0, '', true, 1, false, false, false, 'kitchen', '[]', '[]', now()),
  ('m-ujë', 'c-drinks', 'Ujë', '', '', '', 1.0, '', true, 0, false, false, false, 'bar', '[]', '[]', now());
INSERT INTO tables (id, number, seats, occupied, assigned_waiter_id, device_key, session_id) VALUES
  ('t-7', 7, 4, true, 'u-waiter', 'key7', 's7'), ('t-8', 8, 2, false, NULL, 'key8', 's8');
INSERT INTO orders (id, table_id, session_id, status, waiter_id, notes, created_at, updated_at) VALUES
  ('o-1', 't-7', 's7', 'pending', 'u-waiter', '', now(), now()),
  ('o-2', 't-7', 's7', 'served', 'u-waiter', '', now(), now());
INSERT INTO order_items (id, order_id, menu_item_id, name, station, size, addons, quantity, unit_price, subtotal,
  special_instructions) VALUES
  ('oi-1', 'o-1', 'm-solo', 'Pjata Solo', 'kitchen', '', '[]', 2, 4.99, 9.98, 'pa qepë'),
  ('oi-2', 'o-2', 'm-ujë', 'Ujë', 'bar', '', '[]', 1, 1.0, 1.0, '');
INSERT INTO service_requests (id, table_id, session_id, kind, payment_method, status, created_at) VALUES
  ('r-1', 't-7', 's7', 'bill', 'cash', 'open', now());
INSERT INTO feedback (id, table_id, session_id, rating, tags, comment, created_at) VALUES
  ('f-1', 't-7', 's7', 5, '[]', 'Shumë mirë', now());
INSERT INTO inventory_items (id, name, unit, quantity_on_hand, low_stock_threshold, cost_per_unit, created_at,
  updated_at) VALUES ('inv-1', 'Levrek', 'kg', 10, 2, 8, now(), now());
INSERT INTO inventory_transactions (id, inventory_item_id, transaction_type, quantity_change, notes,
  reference_order_id, created_by, created_at) VALUES ('tx-1', 'inv-1', 'consumption', -1, '', 'o-1', NULL, now());
INSERT INTO menu_item_ingredients (id, menu_item_id, inventory_item_id, quantity_needed) VALUES
  ('mi-1', 'm-solo', 'inv-1', 0.3);
INSERT INTO payments (id, order_id, stripe_payment_intent_id, amount, currency, status, stripe_client_secret,
  created_at, updated_at) VALUES ('p-1', 'o-2', 'pi_1', 1.0, 'eur', 'succeeded', '', now(), now());
"""


@pytest.fixture
def fresh_db():
    _run(_script("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))


def test_tenancy_migration_moves_everything_into_peshku_and_back(fresh_db, monkeypatch):
    _alembic(monkeypatch, "upgrade", "0005")
    _run(_script(PRE_TENANCY_DATA))
    schema_0005 = _run(_schema)
    counts = _run(_counts)
    assert counts["orders"] == 2 and counts["users"] == 5

    _alembic(monkeypatch, "upgrade", "head")

    def check_upgraded(conn):
        assert _counts(conn) == counts
        for t in TABLES[1:]:
            owners = conn.execute(sa.text(f'SELECT DISTINCT restaurant_id FROM "{t}"')).scalars().all()
            assert owners == [PESHKU], t
        slug = conn.execute(sa.text("SELECT slug FROM restaurants")).scalars().all()
        assert slug == ["peshku-i-pite"]
        members = conn.execute(sa.text("SELECT user_id, role, active FROM memberships ORDER BY user_id")).all()
        assert [tuple(m) for m in members] == [
            ("u-admin", "owner", True), ("u-gone", "waiter", False), ("u-kitchen", "kitchen", True),
            ("u-waiter", "waiter", True),
        ]  # fmt: skip
        # Schema now matches the models exactly
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
        assert diff == [], diff
        # The database itself refuses a cross-restaurant reference
        conn.execute(
            sa.text(
                "INSERT INTO restaurants (id, name, slug, status, plan, is_demo, timezone, currency, default_language,"
                " branding, settings, created_at, updated_at) VALUES ('r-2', 'Other', 'other', 'trial', 'starter',"
                " false, 'UTC', 'EUR', 'sq', '{}', '{}', now(), now())"
            )
        )
        with pytest.raises(sa.exc.IntegrityError):
            with conn.begin_nested():
                conn.execute(
                    sa.text(
                        "INSERT INTO menu_items (id, restaurant_id, category_id, name, name_en, description,"
                        " description_en, price, image_url, available, sort_order, is_popular, is_signature,"
                        " is_alcoholic, station, sizes, addons, created_at) VALUES ('m-x', 'r-2', 'c-fish', 'x', '',"
                        " '', '', 1, '', true, 0, false, false, false, 'kitchen', '[]', '[]', now())"
                    )
                )
        conn.execute(sa.text("DELETE FROM restaurants WHERE id = 'r-2'"))

    _run(check_upgraded)

    # A role change made after the upgrade survives a downgrade (manager → the old app's admin)
    _run(lambda c: c.execute(sa.text("UPDATE memberships SET role = 'manager' WHERE user_id = 'u-waiter'")))
    _alembic(monkeypatch, "downgrade", "0005")
    assert _run(_counts) == counts
    assert _run(_schema) == schema_0005
    assert _run(lambda c: c.execute(sa.text("SELECT role FROM users WHERE id = 'u-waiter'")).scalar()) == "admin"
    assert _run(lambda c: c.execute(sa.text("SELECT role FROM users WHERE id = 'u-admin'")).scalar()) == "admin"

    _alembic(monkeypatch, "upgrade", "head")  # and up again
    assert _run(_counts) == counts


def test_downgrade_refuses_with_a_second_restaurant(fresh_db, monkeypatch):
    _alembic(monkeypatch, "upgrade", "0005")
    _run(_script(PRE_TENANCY_DATA))
    _alembic(monkeypatch, "upgrade", "head")
    _run(
        lambda c: c.execute(
            sa.text(
                "INSERT INTO restaurants (id, name, slug, status, plan, is_demo, timezone, currency, default_language,"
                " branding, settings, created_at, updated_at) VALUES ('r-2', 'Other', 'other', 'trial', 'starter',"
                " false, 'UTC', 'EUR', 'sq', '{}', '{}', now(), now())"
            )
        )
    )
    with pytest.raises(RuntimeError, match="Refusing to downgrade"):
        _alembic(monkeypatch, "downgrade", "0005")


def test_empty_database_migrates_cleanly(fresh_db, monkeypatch):
    _alembic(monkeypatch, "upgrade", "head")
    assert _run(lambda c: c.execute(sa.text("SELECT count(*) FROM restaurants")).scalar()) == 0
    assert _run(lambda c: compare_metadata(MigrationContext.configure(c), Base.metadata)) == []


def test_realtime_migration_keeps_every_order(fresh_db, monkeypatch):
    _alembic(monkeypatch, "upgrade", "0005")
    _run(_script(PRE_TENANCY_DATA))
    _alembic(monkeypatch, "upgrade", "0007")
    counts = _run(_counts)
    schema_0007 = _run(_schema)

    _alembic(monkeypatch, "upgrade", "0008")

    def check(conn):
        assert _counts(conn) == counts
        assert conn.execute(sa.text("SELECT event_seq FROM restaurants")).scalars().all() == [0]
        keys = conn.execute(sa.text("SELECT DISTINCT client_request_id FROM orders")).scalars().all()
        assert keys == [None]  # old orders have no key, and NULLs never collide
        # The database itself refuses a second order with the same key
        conn.execute(
            sa.text("UPDATE orders SET client_request_id = 'same-key-1' WHERE id = (SELECT min(id) FROM orders)")
        )
        with pytest.raises(sa.exc.IntegrityError):
            with conn.begin_nested():
                conn.execute(sa.text("UPDATE orders SET client_request_id = 'same-key-1'"))
        conn.execute(sa.text("UPDATE orders SET client_request_id = NULL"))

    _run(check)
    _alembic(monkeypatch, "downgrade", "0007")
    assert _run(_counts) == counts
    assert _run(_schema) == schema_0007


def test_guest_app_migration_adds_allergens_and_keeps_branding(fresh_db, monkeypatch):
    _alembic(monkeypatch, "upgrade", "0005")
    _run(_script(PRE_TENANCY_DATA))
    _alembic(monkeypatch, "upgrade", "0008")
    # A restaurant that already wrote its own intro keeps it
    _run(
        lambda c: c.execute(
            sa.text("UPDATE restaurants SET branding = CAST(:b AS json) WHERE slug = 'peshku-i-pite'").bindparams(
                b='{"accent": "#E9963F", "intro": {"sq": "Ime", "en": "Mine"}}'
            )
        )
    )
    counts = _run(_counts)
    _alembic(monkeypatch, "upgrade", "0009")

    def check(conn):
        assert _counts(conn) == counts
        assert conn.execute(sa.text("SELECT DISTINCT CAST(allergens AS text) FROM menu_items")).scalars().all() == [
            "[]"
        ]
        branding = conn.execute(sa.text("SELECT branding FROM restaurants")).scalar_one()
        assert branding["accent"] == "#E9963F"
        assert branding["intro"] == {"sq": "Ime", "en": "Mine"}  # not overwritten
        assert branding["hours"]["en"] == "Every day 16:00 – 00:00"  # added

    _run(check)
    _alembic(monkeypatch, "downgrade", "0008")
    assert _run(_counts) == counts


def test_role_dashboards_migration_is_additive_and_reversible(fresh_db, monkeypatch):
    _alembic(monkeypatch, "upgrade", "0005")
    _run(_script(PRE_TENANCY_DATA))
    _alembic(monkeypatch, "upgrade", "0009")
    counts = _run(_counts)
    _alembic(monkeypatch, "upgrade", "0010")

    def check(conn):
        assert _counts(conn) == counts
        assert conn.execute(sa.text("SELECT DISTINCT CAST(option_groups AS text) FROM menu_items")).scalars().all() == [
            "[]"
        ]
        # Old orders simply have no step times yet
        assert conn.execute(sa.text("SELECT count(*) FROM orders WHERE ready_at IS NOT NULL")).scalar() == 0
        assert conn.execute(sa.text("SELECT count(*) FROM tab_closures")).scalar() == 0

    _run(check)
    _alembic(monkeypatch, "downgrade", "0009")
    assert _run(_counts) == counts
