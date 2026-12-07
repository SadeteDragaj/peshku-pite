"""Tenancy models: Restaurant (the tenant), Branch, Zone, Membership, Invite, Device, AuditLog,
SupportSession."""

import uuid
from datetime import datetime, timezone
from enum import StrEnum
from typing import TYPE_CHECKING

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.user import User

from app.db.tenancy import BranchScoped, TenantScoped, tenant_table_args


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


class RestaurantStatus(StrEnum):
    TRIAL = "trial"
    ACTIVE = "active"
    SUSPENDED = "suspended"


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


class Restaurant(Base):
    """The tenant. Not TenantScoped itself: it *is* the scope."""

    __tablename__ = "restaurants"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    slug: Mapped[str] = mapped_column(String(63), unique=True, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default=RestaurantStatus.TRIAL, nullable=False)
    plan: Mapped[str] = mapped_column(String(40), default="starter", nullable=False)
    trial_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # When guests could start ordering. Self sign-ups stay NULL until the owner finishes
    # onboarding ("Go live"); restaurants created any other way are live from the start.
    live_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=_now, nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Europe/Tirane", nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="EUR", nullable=False)
    default_language: Mapped[str] = mapped_column(String(5), default="sq", nullable=False)
    # {"logo_url", "cover_url", "accent", "font", "colors": {...}, "instagram", ...} – see Phase 6
    branding: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    # Operational settings, e.g. {"kds_amber_min": 8, "kds_red_min": 15}
    settings: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    # Last real-time event number (app.models.event). Bumped under the row lock in the same
    # transaction as the change, so events are numbered in commit order without gaps.
    event_seq: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)


class Branch(TenantScoped, Base):
    __tablename__ = "branches"
    __table_args__ = tenant_table_args(
        "branches", UniqueConstraint("restaurant_id", "slug", name="uq_branches_restaurant_slug"), referenced=True
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    slug: Mapped[str] = mapped_column(String(63), nullable=False)
    address: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Guests can't send new orders while paused (kitchen overloaded, closing time)
    ordering_paused: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class Zone(TenantScoped, BranchScoped, Base):
    """An area of a branch (terrace, inside, bar) that groups tables."""

    __tablename__ = "zones"
    __table_args__ = tenant_table_args("zones", branch=True, referenced=True)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Membership(TenantScoped, Base):
    """A user's role in one restaurant. Users are global; their access is per restaurant."""

    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("restaurant_id", "user_id", name="uq_memberships_restaurant_user"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    # Lets the unit of work insert a new User before its Membership in one flush
    user: Mapped["User"] = relationship(lazy="raise")
    # Branch ids this member works in; empty list = every branch
    branch_ids: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    # Last authenticated request (updated at most once a minute) – "staff on shift"
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Invite(TenantScoped, Base):
    """A link that lets someone join the restaurant with a role. Only the token's hash is stored."""

    __tablename__ = "invites"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    branch_ids: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    invited_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class DeviceKind(StrEnum):
    KITCHEN = "kitchen"  # kitchen display: gets a long-lived device token
    TABLE = "table"  # guest tablet on one table: gets the table's device key


class Device(TenantScoped, BranchScoped, Base):
    """A tablet paired with a one-time code, so it stays signed in for the whole shift (and after).

    Only the pairing code's hash is stored; it expires after a few minutes and works once.
    Revoking a kitchen device invalidates its token; revoking a table device rotates the
    table's key.
    """

    __tablename__ = "devices"
    __table_args__ = tenant_table_args("devices", refs={"table_id": "tables"}, branch=True)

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
    __table_args__ = tenant_table_args("audit_logs", refs={"branch_id": "branches"})

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    branch_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    entity: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    data: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False, index=True)


class SupportSession(TenantScoped, Base):
    """A Tablio super-admin's time-limited access to one restaurant, granted for a stated reason.

    The owners are emailed when it starts and can end it; every change made during it is in
    the restaurant's audit log (``support_*`` actions).
    """

    __tablename__ = "support_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    admin_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    reason: Mapped[str] = mapped_column(String(300), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_by: Mapped[str | None] = mapped_column(String(36), nullable=True)  # user id (admin or owner)
    owners_notified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
