"""Tenancy models: Restaurant (the tenant), Branch, Zone, Membership, AuditLog."""

import uuid
from datetime import datetime, timezone
from enum import StrEnum
from typing import TYPE_CHECKING

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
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
    timezone: Mapped[str] = mapped_column(String(64), default="Europe/Tirane", nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="EUR", nullable=False)
    default_language: Mapped[str] = mapped_column(String(5), default="sq", nullable=False)
    # {"logo_url", "cover_url", "accent", "font", "colors": {...}, "instagram", ...} – see Phase 6
    branding: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    # Operational settings, e.g. {"kds_amber_min": 8, "kds_red_min": 15}
    settings: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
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
