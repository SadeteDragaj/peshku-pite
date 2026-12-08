"""Tenancy models: Tenant (one row per client restaurant, with its configuration), Zone, Device,
AuditLog."""

import uuid
from datetime import datetime, timezone
from enum import StrEnum

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.tenancy import TenantScoped, tenant_table_args


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


# Slugs that would clash with app routes (/{slug}/…) or the API
RESERVED_SLUGS = frozenset(
    {
        "api",
        "ws",
        "admin",
        "login",
        "logout",
        "signup",
        "onboarding",
        "invite",
        "pair",
        "demo",
        "t",
        "menu",
        "tables",
        "kitchen",
        "waiter",
        "manager",
        "owner",
        "menu-manager",
        "inventory",
        "analytics",
        "static",
        "assets",
        "brand",
        "help",
        "support",
        "billing",
        "settings",
        "www",
        "app",
        "platform",
        "media",
        "pricing",
        "terms",
        "privacy",
        "about",
        "contact",
        "blog",
        "docs",
        "status",
        "tablio",
        "new",
    }
)


class Tenant(Base):
    """A client restaurant and its whole configuration. Not TenantScoped itself: it *is* the scope.

    Branding lives in columns; what a tenant may use is in ``features`` and how it works in
    ``settings``. Read both through ``app.core.tenant_config.config(tenant)``, never as raw JSON.
    """

    __tablename__ = "tenants"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    slug: Mapped[str] = mapped_column(String(63), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    # Optional own host: "kafeterra" → kafeterra.<APP_DOMAIN>, or a full host name
    subdomain: Mapped[str | None] = mapped_column(String(253), unique=True, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    logo_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    favicon_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    cover_image_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    primary_color: Mapped[str] = mapped_column(String(7), default="#3F4A3A", nullable=False)
    secondary_color: Mapped[str] = mapped_column(String(7), default="#6B665D", nullable=False)
    accent_color: Mapped[str] = mapped_column(String(7), default="#3F4A3A", nullable=False)
    font_family: Mapped[str] = mapped_column(String(40), default="fraunces", nullable=False)
    default_language: Mapped[str] = mapped_column(String(5), default="sq", nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="EUR", nullable=False)
    time_zone: Mapped[str] = mapped_column(String(64), default="Europe/Tirane", nullable=False)
    features: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    settings: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    # Internal: last real-time event number (app.models.event). Bumped under the row lock in the
    # same transaction as the change, so events are numbered in commit order without gaps.
    event_seq: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0", nullable=False)


class Zone(TenantScoped, Base):
    """An area of the restaurant (terrace, inside, bar) that groups tables."""

    __tablename__ = "zones"
    __table_args__ = tenant_table_args("zones", referenced=True)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class DeviceKind(StrEnum):
    KITCHEN = "kitchen"  # kitchen display: gets a long-lived device token
    TABLE = "table"  # guest tablet on one table: gets the table's device key


class Device(TenantScoped, Base):
    """A tablet paired with a one-time code, so it stays signed in for the whole shift (and after).

    Only the pairing code's hash is stored; it expires after a few minutes and works once.
    Revoking a kitchen device invalidates its token; revoking a table device rotates the
    table's key.
    """

    __tablename__ = "devices"
    __table_args__ = tenant_table_args("devices", refs={"table_id": "tables"})

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    table_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    pairing_code_hash: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    pairing_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    paired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class AuditLog(TenantScoped, Base):
    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    entity: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    data: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False, index=True)
