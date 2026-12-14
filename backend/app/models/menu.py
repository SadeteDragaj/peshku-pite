"""Menu ORM models: MenuCategory and MenuItem."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.db.tenancy import TenantScoped, tenant_table_args


class Station:
    """Where an item is prepared – drives the kitchen / bar filter on the KDS."""

    KITCHEN = "kitchen"
    BAR = "bar"


class MenuCategory(TenantScoped, Base):
    __tablename__ = "menu_categories"
    __table_args__ = tenant_table_args(
        "menu_categories",
        UniqueConstraint("tenant_id", "name", name="uq_menu_categories_tenant_name"),
        referenced=True,
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    name_en: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Hotels only: served between these local times, "HH:MM" (None = all day)
    available_from: Mapped[str | None] = mapped_column(String(5), nullable=True)
    available_to: Mapped[str | None] = mapped_column(String(5), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    items: Mapped[list["MenuItem"]] = relationship(
        back_populates="category", cascade="all, delete-orphan", lazy="selectin"
    )


class MenuItem(TenantScoped, Base):
    __tablename__ = "menu_items"
    __table_args__ = tenant_table_args("menu_items", refs={"category_id": "menu_categories"}, referenced=True)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    category_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    name_en: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    description_en: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Base price. 0 means "price not set yet" – such items can't be ordered.
    price: Mapped[float] = mapped_column(Float, nullable=False)
    image_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    available: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    # Tablet extras
    is_popular: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_signature: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_alcoholic: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    station: Mapped[str] = mapped_column(String(20), default=Station.KITCHEN, nullable=False)
    # [{"code": "S", "price": 4.99}, ...] – empty list = no size choice
    sizes: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    # [{"id": "tartar", "name": "Salcë tartar", "name_en": "Tartar sauce", "price": 0.49}, ...]
    addons: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    # Allergen and diet codes from app.schemas.menu.ALLERGENS, e.g. ["gluten", "dairy", "spicy"].
    # Empty = not recorded (the guest app then says nothing, never "allergen-free").
    allergens: Mapped[list] = mapped_column(JSON, default=list, server_default="[]", nullable=False)
    # General modifiers: [{"id", "name", "name_en", "required": bool, "max": int (0 = no limit),
    #   "options": [{"id", "name", "name_en", "price"}]}] – see app.schemas.menu.OptionGroup
    option_groups: Mapped[list] = mapped_column(JSON, default=list, server_default="[]", nullable=False)
    # When it was last marked sold out (shown to staff: "Mbaroi 18:40")
    sold_out_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    category: Mapped["MenuCategory"] = relationship(back_populates="items", lazy="selectin")
