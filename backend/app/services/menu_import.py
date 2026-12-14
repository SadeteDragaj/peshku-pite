"""Load a restaurant's menu from a JSON file – how a new client's printed menu gets into Tablio.

    {"categories": [{"name": "Antipasta", "name_en": "Appetizers", "items": [
        {"name": "Edamame", "description": "me kripë Maldon", "description_en": "with Maldon salt",
         "price": 5.5, "is_signature": false, "station": "kitchen", "sizes": [], "allergens": ["soy"]}]}]}

A hotel's category may also have ``"available_from": "06:30", "available_to": "11:00"``.

Only adds: a category is matched by name, a dish by name within its category, and anything already
there is left exactly as it is (the owner may have changed it in the menu manager). Running the same
file twice adds nothing. The whole file is checked before anything is written. Photos are added
in the menu manager afterwards (image_url in the file is ignored).
"""

from __future__ import annotations

from dataclasses import dataclass, field

from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.menu import MenuCategory, MenuItem, Station
from app.schemas.menu import MenuItemCreate, ServingHours
from app.services import events


class ItemIn(MenuItemCreate):
    category_id: str = ""  # set from the category it is listed under


class CategoryIn(ServingHours):
    name: str = Field(min_length=1, max_length=120)
    name_en: str = Field(default="", max_length=120)
    description: str = ""
    items: list[ItemIn] = []

    @model_validator(mode="after")
    def _names_unique(self):
        names = [i.name for i in self.items]
        repeats = sorted({n for n in names if names.count(n) > 1})
        if repeats:
            raise ValueError(f"category '{self.name}' lists {', '.join(repeats)} more than once")
        return self


class MenuFile(BaseModel):
    categories: list[CategoryIn] = Field(min_length=1)

    @model_validator(mode="after")
    def _check(self):
        names = [c.name for c in self.categories]
        if len(set(names)) != len(names):
            raise ValueError("category names repeat")
        for c in self.categories:
            for i in c.items:
                if i.station not in (Station.KITCHEN, Station.BAR):
                    raise ValueError(f"{i.name}: station must be kitchen or bar")
        return self


@dataclass
class Report:
    categories_added: list[str] = field(default_factory=list)
    items_added: int = 0
    items_kept: int = 0


async def import_menu(db: AsyncSession, data: dict) -> Report:
    """Add *data*'s missing categories and dishes to the current tenant's menu and commit."""
    menu = MenuFile.model_validate(data)  # raises ValidationError before anything is written
    report = Report()
    next_cat = (await db.execute(select(func.coalesce(func.max(MenuCategory.sort_order) + 1, 0)))).scalar_one()
    for cat_in in menu.categories:
        cat = (await db.execute(select(MenuCategory).where(MenuCategory.name == cat_in.name))).scalar_one_or_none()
        if cat is None:
            cat = MenuCategory(
                name=cat_in.name,
                name_en=cat_in.name_en,
                description=cat_in.description,
                sort_order=next_cat,
                available_from=cat_in.available_from,
                available_to=cat_in.available_to,
            )
            next_cat += 1
            db.add(cat)
            await db.flush()
            report.categories_added.append(cat.name)
        existing = set((await db.execute(select(MenuItem.name).where(MenuItem.category_id == cat.id))).scalars().all())
        next_item = len(existing)
        for item_in in cat_in.items:
            if item_in.name in existing:
                report.items_kept += 1
                continue
            values = item_in.model_dump(exclude={"category_id", "sort_order", "image_url"})
            db.add(MenuItem(**values, category_id=cat.id, sort_order=next_item))
            next_item += 1
            report.items_added += 1
    if report.items_added or report.categories_added:
        events.record(db, {"event": "menu_changed"})
    await events.commit_and_publish(db)
    return report
