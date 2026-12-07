"""configuration-based tenancy: one ``tenants`` table; no branches, memberships, invites, support

**Destructive – back up first** (``pg_dump``). Approved 2026-12-07.

1. Deletes the sales demo (slug ``tablio-demo``, ``is_demo``) and every row it owns, including
   its staff users. Nothing else is deleted.
2. Creates ``tenants`` (id, slug, name, subdomain, is_active, logo/favicon/cover URLs, primary /
   secondary / accent colour, font, language, currency, time zone, features, settings,
   created_at, event_seq) and copies every restaurant into it with the **same id**:
   * ``is_active`` = status was not "suspended"
   * branding JSON → the columns (Peshku: ink #183A3D primary, teal #2F8C83 secondary,
     orange #E9963F accent); the guest texts (tagline, address, Instagram, intro, about,
     hours, highlights) → ``settings.guest``; other brand colours → ``settings.palette``
   * kitchen timers and stations stay in ``settings``; a paused branch → ``ordering_paused``
   * the app's ``/brand/…`` and ``/menu/…`` images (Peshku's logo, cover and dish photos)
     move to the tenant's uploads (``/media/<id>/…``, files from ``backend/tenant_assets``)
3. Every tenant table: ``restaurant_id`` → ``tenant_id`` (FK → ``tenants``); ``branch_id``
   dropped (each restaurant had one branch).
4. ``users`` gets ``tenant_id`` and ``last_seen_at``; role, active flag and last seen come from
   the user's membership (refused if anyone is a member of two restaurants).
5. Drops ``memberships``, ``invites``, ``support_sessions``, ``branches``, ``restaurants``.

Row counts of every kept table are compared before and after; any difference aborts.
There is no downgrade: restore the backup.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-07
"""

import json
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0012"
down_revision: Union[str, None] = "0011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)
DEMO_SLUG = "tablio-demo"

# Tenant-owned tables, children first (the order rows are deleted in)
TENANT_TABLES = [
    "events",
    "audit_logs",
    "devices",
    "payments",
    "inventory_transactions",
    "menu_item_ingredients",
    "order_items",
    "tab_closures",
    "feedback",
    "service_requests",
    "orders",
    "tables",
    "zones",
    "menu_items",
    "menu_categories",
    "inventory_items",
]
DROPPED = ["support_sessions", "invites", "memberships", "branches"]
WITH_BRANCH = [
    "events", "audit_logs", "devices", "tab_closures", "feedback", "service_requests", "orders", "tables", "zones",
]  # fmt: skip
RENAMED_UNIQUES = {
    "tables": ("uq_tables_restaurant_number", "uq_tables_tenant_number"),
    "orders": ("uq_orders_restaurant_client_request", "uq_orders_tenant_client_request"),
    "events": ("uq_events_restaurant_seq", "uq_events_tenant_seq"),
    "inventory_items": ("uq_inventory_items_restaurant_name", "uq_inventory_items_tenant_name"),
    "menu_categories": ("uq_menu_categories_restaurant_name", "uq_menu_categories_tenant_name"),
}
FONTS = {"outfit", "sora", "inter", "fraunces", "lora", "dm-serif-display"}
FEATURES = {
    "call_waiter": True,
    "request_bill": True,
    "ratings": True,
    "allergens": True,
    "english_menu": True,
    "tablet_pairing": True,
    "analytics": True,
    "inventory": False,
}
OPS_KEYS = ("kitchen_warn_min", "kitchen_late_min", "ticket_target_min", "stations")
GUEST_KEYS = ("tagline", "address", "instagram", "intro", "about", "hours", "highlights")


def _json(value):
    if isinstance(value, str):
        return json.loads(value or "{}")
    return value or {}


def _hex(value) -> str | None:
    if isinstance(value, str) and len(value) == 7 and value.startswith("#"):
        try:
            int(value[1:], 16)
            return value.upper()
        except ValueError:
            return None
    return None


def _media(url: str, tenant_id: str) -> str:
    """The app's own /brand/… and /menu/… images now live in the tenant's uploads."""
    if isinstance(url, str) and url.startswith(("/brand/", "/menu/")):
        return f"/media/{tenant_id}{url}"
    return url or ""


def _counts(conn) -> dict[str, int]:
    tables = TENANT_TABLES + ["users"]
    return {t: conn.execute(sa.text(f'SELECT count(*) FROM "{t}"')).scalar() for t in tables}


def _delete_demo(conn) -> None:
    demo = conn.execute(sa.text("SELECT id FROM restaurants WHERE slug = :s AND is_demo"), {"s": DEMO_SLUG}).scalar()
    if demo is None:
        return
    staff = (
        conn.execute(
            sa.text(
                "SELECT user_id FROM memberships m WHERE restaurant_id = :d AND NOT EXISTS "
                "(SELECT 1 FROM memberships o WHERE o.user_id = m.user_id AND o.restaurant_id <> :d)"
            ),
            {"d": demo},
        )
        .scalars()
        .all()
    )
    for table in TENANT_TABLES + DROPPED:
        conn.execute(sa.text(f'DELETE FROM "{table}" WHERE restaurant_id = :d'), {"d": demo})
    for user_id in staff:
        conn.execute(sa.text("DELETE FROM users WHERE id = :u AND NOT is_superadmin"), {"u": user_id})
    conn.execute(sa.text("DELETE FROM restaurants WHERE id = :d"), {"d": demo})


def _create_tenants() -> None:
    op.create_table(
        "tenants",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("slug", sa.String(63), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("subdomain", sa.String(253), nullable=True),
        sa.Column("is_active", sa.Boolean, nullable=False),
        sa.Column("logo_url", sa.String(500), nullable=False),
        sa.Column("favicon_url", sa.String(500), nullable=False),
        sa.Column("cover_image_url", sa.String(500), nullable=False),
        sa.Column("primary_color", sa.String(7), nullable=False),
        sa.Column("secondary_color", sa.String(7), nullable=False),
        sa.Column("accent_color", sa.String(7), nullable=False),
        sa.Column("font_family", sa.String(40), nullable=False),
        sa.Column("default_language", sa.String(5), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("time_zone", sa.String(64), nullable=False),
        sa.Column("features", sa.JSON, nullable=False),
        sa.Column("settings", sa.JSON, nullable=False),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("event_seq", sa.BigInteger, server_default="0", nullable=False),
        sa.UniqueConstraint("subdomain"),
    )
    op.create_index("ix_tenants_slug", "tenants", ["slug"], unique=True)


def _copy_restaurants(conn) -> None:
    paused = {
        rid for (rid,) in conn.execute(sa.text("SELECT DISTINCT restaurant_id FROM branches WHERE ordering_paused"))
    }
    tenants = sa.table(
        "tenants",
        *(
            sa.column(c, sa.JSON if c in ("features", "settings") else None)
            for c in (
                "id",
                "slug",
                "name",
                "subdomain",
                "is_active",
                "logo_url",
                "favicon_url",
                "cover_image_url",
                "primary_color",
                "secondary_color",
                "accent_color",
                "font_family",
                "default_language",
                "currency",
                "time_zone",
                "features",
                "settings",
                "created_at",
                "event_seq",
            )  # fmt: skip
        ),
    )
    rows = conn.execute(
        sa.text(
            "SELECT id, slug, name, status, timezone, currency, default_language, branding, settings, "
            "created_at, event_seq FROM restaurants"
        )
    ).mappings()
    out = []
    for r in rows:
        b, old = _json(r["branding"]), _json(r["settings"])
        colors = {k: v for k, v in (b.get("colors") or {}).items() if _hex(v)}
        logo = _media(b.get("logo_url") or "", r["id"])
        font = str(b.get("font") or "outfit").lower()
        settings = {k: old[k] for k in OPS_KEYS if k in old}
        settings["ordering_paused"] = r["id"] in paused
        settings["guest"] = {k: b[k] for k in GUEST_KEYS if b.get(k)}
        settings["palette"] = {k: v.upper() for k, v in colors.items() if k not in ("ink", "teal", "orange")}
        display = b.get("display_name")
        out.append(
            {
                "id": r["id"],
                "slug": r["slug"],
                "name": display.strip() if isinstance(display, str) and display.strip() else r["name"],
                "subdomain": None,
                "is_active": r["status"] != "suspended",
                "logo_url": logo,
                "favicon_url": logo,
                "cover_image_url": _media(b.get("cover_url") or "", r["id"]),
                "primary_color": _hex(colors.get("ink")) or "#16181A",
                "secondary_color": _hex(colors.get("teal")) or "#5F6368",
                "accent_color": _hex(b.get("accent")) or "#C8F135",
                "font_family": font if font in FONTS else "outfit",
                "default_language": r["default_language"],
                "currency": r["currency"],
                "time_zone": r["timezone"],
                "features": dict(FEATURES),
                "settings": settings,
                "created_at": r["created_at"],
                "event_seq": r["event_seq"],
            }
        )
    if out:
        op.bulk_insert(tenants, out)
    # Peshku's dish photos shipped with the app (/menu/…) → its uploads
    conn.execute(
        sa.text(
            "UPDATE menu_items SET image_url = '/media/' || restaurant_id || image_url "
            "WHERE image_url LIKE '/menu/%' OR image_url LIKE '/brand/%'"
        )
    )


def _retarget(conn, table: str) -> None:
    # Foreign keys to restaurants (names differ between tables) go; tenant_id gets its own
    for (name,) in conn.execute(
        sa.text(
            "SELECT conname FROM pg_constraint WHERE contype = 'f' AND conrelid = CAST(:t AS regclass) "
            "AND confrelid = CAST('restaurants' AS regclass)"
        ),
        {"t": table},
    ):
        op.drop_constraint(name, table, type_="foreignkey")
    if table in WITH_BRANCH:
        op.drop_column(table, "branch_id")  # its composite FK to branches and its index go with it
    op.alter_column(table, "restaurant_id", new_column_name="tenant_id")
    op.execute(f'ALTER INDEX IF EXISTS "ix_{table}_restaurant_id" RENAME TO "ix_{table}_tenant_id"')
    if table in RENAMED_UNIQUES:
        old, new = RENAMED_UNIQUES[table]
        op.execute(f'ALTER TABLE "{table}" RENAME CONSTRAINT "{old}" TO "{new}"')
    op.create_foreign_key(f"{table}_tenant_id_fkey", table, "tenants", ["tenant_id"], ["id"])


def _users(conn) -> None:
    twice = conn.execute(
        sa.text("SELECT user_id FROM memberships GROUP BY user_id HAVING count(*) > 1 LIMIT 1")
    ).scalar()
    if twice is not None:
        raise RuntimeError(f"User {twice} works at two restaurants – give them one email per restaurant first")
    op.add_column("users", sa.Column("tenant_id", sa.String(36), nullable=True))
    op.add_column("users", sa.Column("last_seen_at", TS, nullable=True))
    conn.execute(
        sa.text(
            "UPDATE users u SET tenant_id = m.restaurant_id, role = m.role, active = (u.active AND m.active), "
            "last_seen_at = m.last_seen_at FROM memberships m WHERE m.user_id = u.id"
        )
    )
    op.create_index("ix_users_tenant_id", "users", ["tenant_id"])
    op.create_foreign_key("users_tenant_id_fkey", "users", "tenants", ["tenant_id"], ["id"])


def upgrade() -> None:
    conn = op.get_bind()
    _delete_demo(conn)
    before = _counts(conn)

    _create_tenants()
    _copy_restaurants(conn)
    for table in TENANT_TABLES:
        _retarget(conn, table)
    _users(conn)
    for table in DROPPED:
        op.drop_table(table)
    op.drop_table("restaurants")

    after = _counts(conn)
    if after != before:
        changed = {t: (before[t], after[t]) for t in before if before[t] != after[t]}
        raise RuntimeError(f"Row counts changed during the migration: {changed}")


def downgrade() -> None:
    raise RuntimeError(
        "0012 cannot be undone automatically (branches, memberships and the demo are gone): "
        "restore the backup taken before upgrading."
    )
