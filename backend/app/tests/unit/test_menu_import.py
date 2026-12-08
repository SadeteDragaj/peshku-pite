"""Importing a client's menu from a file: adds what is missing, never touches what is there,
writes nothing when the file is wrong, and only ever into the restaurant it is run for."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.core.tenant import TenantContext, system_scope, tenant_scope
from app.models.menu import MenuCategory, MenuItem
from app.services.menu_import import MenuFile, import_menu
from app.tests.conftest import TENANT_A, async_session_test, make_tenant

TENANT_B = TenantContext(tenant_id="rest-b", slug="salt-b", timezone="Europe/Tirane")
MENU = {
    "categories": [
        {"name": "Antipasta", "name_en": "Appetizers", "items": [
            {"name": "Edamame", "description": "me kripë Maldon", "description_en": "with Maldon salt", "price": 5.5},
            {"name": "Chef's Selection", "price": 59,
             "sizes": [{"code": "S", "price": 59}, {"code": "L", "price": 75}]},
        ]},
        {"name": "Ëmbëlsira", "name_en": "Desserts", "items": [{"name": "Lava Cake", "price": 7.5}]},
    ]
}  # fmt: skip


async def _menu(ctx: TenantContext) -> dict[str, list[tuple[str, float]]]:
    async with async_session_test() as db:
        with tenant_scope(ctx):
            cats = (await db.execute(select(MenuCategory).order_by(MenuCategory.sort_order))).scalars().all()
            out = {}
            for c in cats:
                items = (
                    await db.execute(select(MenuItem).where(MenuItem.category_id == c.id).order_by(MenuItem.sort_order))
                ).scalars()
                out[c.name] = [(i.name, i.price) for i in items]
            return out


async def _import(ctx: TenantContext, data: dict):
    async with async_session_test() as db:
        with tenant_scope(ctx):
            return await import_menu(db, data)


@pytest.mark.asyncio
async def test_adds_the_menu_once_and_keeps_owner_changes():
    report = await _import(TENANT_A, MENU)
    assert (report.categories_added, report.items_added) == (["Antipasta", "Ëmbëlsira"], 3)
    menu = await _menu(TENANT_A)
    assert menu == {"Antipasta": [("Edamame", 5.5), ("Chef's Selection", 59)], "Ëmbëlsira": [("Lava Cake", 7.5)]}

    # The owner changes a price; running the same file again adds nothing and keeps their price
    async with async_session_test() as db:
        with tenant_scope(TENANT_A):
            item = (await db.execute(select(MenuItem).where(MenuItem.name == "Edamame"))).scalar_one()
            item.price = 6.0
            await db.commit()
    again = await _import(TENANT_A, MENU)
    assert (again.categories_added, again.items_added, again.items_kept) == ([], 0, 3)
    assert (await _menu(TENANT_A))["Antipasta"][0] == ("Edamame", 6.0)


@pytest.mark.asyncio
async def test_new_dishes_go_after_existing_ones():
    await _import(TENANT_A, {"categories": [{"name": "Antipasta", "items": [{"name": "Old", "price": 1}]}]})
    await _import(TENANT_A, MENU)
    assert [n for n, _ in (await _menu(TENANT_A))["Antipasta"]] == ["Old", "Edamame", "Chef's Selection"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad",
    [
        {"categories": []},
        {"categories": [{"name": "A", "items": [{"name": "X", "price": 0}]}]},
        {"categories": [{"name": "A", "items": [{"name": "X", "price": 1}, {"name": "X", "price": 2}]}]},
        {"categories": [{"name": "A", "items": []}, {"name": "A", "items": []}]},
        {"categories": [{"name": "A", "items": [{"name": "X", "price": 1, "station": "grill"}]}]},
        {"categories": [{"name": "A", "items": [{"name": "X", "price": 1, "allergens": ["glitter"]}]}]},
        {"categories": [{"name": "A", "items": [{"name": "Y", "price": 1}]}, {"name": "B", "items": [{"price": 1}]}]},
    ],
)
async def test_a_wrong_file_writes_nothing(bad):
    with pytest.raises(ValidationError):
        await _import(TENANT_A, bad)
    assert await _menu(TENANT_A) == {}


@pytest.mark.asyncio
async def test_imports_only_into_the_restaurant_it_runs_for():
    async with async_session_test() as db:
        with system_scope():
            await make_tenant(db, TENANT_B, "Salt")
            await db.commit()
    await _import(TENANT_B, MENU)
    assert await _menu(TENANT_A) == {}
    assert len((await _menu(TENANT_B))["Antipasta"]) == 2


@pytest.mark.asyncio
async def test_image_urls_in_the_file_are_ignored():
    data = {
        "categories": [{"name": "A", "items": [{"name": "X", "price": 1, "image_url": "https://evil.example/x.jpg"}]}]
    }
    await _import(TENANT_A, data)
    async with async_session_test() as db:
        with tenant_scope(TENANT_A):
            assert (await db.execute(select(MenuItem.image_url))).scalar_one() == ""


def test_salt_menu_file_is_valid():
    path = Path(__file__).resolve().parents[3] / "menus" / "salt.json"
    menu = MenuFile.model_validate(json.loads(path.read_text(encoding="utf-8")))
    assert len(menu.categories) == 15 and sum(len(c.items) for c in menu.categories) == 92
