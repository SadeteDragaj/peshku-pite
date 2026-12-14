"""Pydantic schemas for menu categories and items."""

from datetime import datetime
from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, Field, field_validator, model_validator

from app.services.menu_hours import check_hours

T = TypeVar("T")


# ---------------------------------------------------------------------------
# Pagination wrapper
# ---------------------------------------------------------------------------
class PaginatedResponse(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    pages: int


# ---------------------------------------------------------------------------
# Item options (sizes & add-ons)
# ---------------------------------------------------------------------------
class SizeOption(BaseModel):
    code: str = Field(max_length=8)  # S | M | L | XL
    price: float = Field(gt=0)


class AddonOption(BaseModel):
    id: str = Field(max_length=40)
    name: str
    name_en: str = ""
    price: float = Field(ge=0)


class OptionChoice(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=120)
    name_en: str = Field(default="", max_length=120)
    price: float = Field(default=0, ge=0, le=1000)


class OptionGroup(BaseModel):
    """A modifier group: "Garnitura" (required, pick 1) or "Salca" (optional, any number).

    ``max`` = most options a guest may pick (0 = no limit). Required groups need at least one.
    """

    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=120)
    name_en: str = Field(default="", max_length=120)
    required: bool = False
    max: int = Field(default=0, ge=0, le=20)
    options: list[OptionChoice] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def _unique_options(self) -> "OptionGroup":
        ids = [o.id for o in self.options]
        if len(set(ids)) != len(ids):
            raise ValueError(f"option ids repeat in group '{self.name}'")
        return self


def _check_groups(groups: list[OptionGroup] | None) -> list[OptionGroup] | None:
    if groups:
        group_ids = [g.id for g in groups]
        option_ids = [o.id for g in groups for o in g.options]
        if len(set(group_ids)) != len(group_ids) or len(set(option_ids)) != len(option_ids):
            raise ValueError("group and option ids must be unique within an item")
    return groups


# ---------------------------------------------------------------------------
# Allergens (EU Regulation 1169/2011, Annex II) and diet labels – a fixed list, so every
# guest app can show them in its own language
# ---------------------------------------------------------------------------
ALLERGEN_CODES = (
    "gluten", "crustaceans", "eggs", "fish", "peanuts", "soy", "dairy", "nuts",
    "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs",
)  # fmt: skip
DIET_CODES = ("gluten_free", "lactose_free", "vegetarian", "vegan", "spicy")
ALLERGENS = (*ALLERGEN_CODES, *DIET_CODES)
Allergen = Literal[ALLERGENS]  # type: ignore[valid-type]


def _unique(codes: list[str]) -> list[str]:
    return list(dict.fromkeys(codes))


# ---------------------------------------------------------------------------
# MenuCategory
# ---------------------------------------------------------------------------
class ServingHours(BaseModel):
    """Hotels only: served between these local times, "HH:MM" (both None = all day)."""

    available_from: str | None = None
    available_to: str | None = None

    @model_validator(mode="after")
    def _hours(self):
        check_hours(self.available_from, self.available_to)
        return self


class MenuCategoryCreate(ServingHours):
    name: str = Field(max_length=120)
    name_en: str = ""
    description: str = ""
    sort_order: int = 0


class MenuCategoryUpdate(ServingHours):
    name: str | None = None
    name_en: str | None = None
    description: str | None = None
    sort_order: int | None = None


class MenuCategoryRead(BaseModel):
    id: str
    name: str
    name_en: str = ""
    description: str
    sort_order: int
    available_from: str | None = None
    available_to: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class MenuCategoryReadWithItems(MenuCategoryRead):
    items: list["MenuItemRead"] = []


# ---------------------------------------------------------------------------
# MenuItem
# ---------------------------------------------------------------------------
class MenuItemCreate(BaseModel):
    category_id: str
    name: str = Field(max_length=200)
    name_en: str = ""
    description: str = ""
    description_en: str = ""
    price: float = Field(gt=0)
    image_url: str = ""
    available: bool = True
    sort_order: int = 0
    is_popular: bool = False
    is_signature: bool = False
    is_alcoholic: bool = False
    station: str = "kitchen"
    sizes: list[SizeOption] = []
    addons: list[AddonOption] = []
    allergens: list[Allergen] = Field(default=[], max_length=len(ALLERGENS))
    option_groups: list[OptionGroup] = Field(default=[], max_length=10)

    @field_validator("allergens")
    @classmethod
    def _dedupe(cls, v: list[str]) -> list[str]:
        return _unique(v)

    _groups = field_validator("option_groups")(classmethod(lambda cls, v: _check_groups(v)))


class MenuItemUpdate(BaseModel):
    category_id: str | None = None
    name: str | None = None
    name_en: str | None = None
    description: str | None = None
    description_en: str | None = None
    is_popular: bool | None = None
    is_signature: bool | None = None
    is_alcoholic: bool | None = None
    station: str | None = None
    sizes: list[SizeOption] | None = None
    addons: list[AddonOption] | None = None
    allergens: list[Allergen] | None = Field(default=None, max_length=len(ALLERGENS))
    option_groups: list[OptionGroup] | None = Field(default=None, max_length=10)
    price: float | None = Field(default=None, gt=0)
    image_url: str | None = None
    available: bool | None = None
    sort_order: int | None = None

    @field_validator("allergens")
    @classmethod
    def _dedupe(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else _unique(v)

    _groups = field_validator("option_groups")(classmethod(lambda cls, v: _check_groups(v)))


class MenuItemRead(BaseModel):
    id: str
    category_id: str
    name: str
    name_en: str = ""
    description: str
    description_en: str = ""
    price: float
    image_url: str
    available: bool
    sort_order: int
    is_popular: bool = False
    is_signature: bool = False
    is_alcoholic: bool = False
    station: str = "kitchen"
    sizes: list[SizeOption] = []
    addons: list[AddonOption] = []
    allergens: list[str] = []
    option_groups: list[OptionGroup] = []
    sold_out_at: datetime | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


# Rebuild forward refs so MenuCategoryReadWithItems can see MenuItemRead
MenuCategoryReadWithItems.model_rebuild()
