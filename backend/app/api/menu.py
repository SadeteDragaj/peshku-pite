"""Menu category & item CRUD endpoints with pagination."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import Principal, get_db, require
from app.core.permissions import Perm
from app.core.tenant_config import is_hotel
from app.models.menu import MenuCategory, MenuItem
from app.models.order import OrderItem
from app.schemas.menu import (
    MenuCategoryCreate,
    MenuCategoryRead,
    MenuCategoryReadWithItems,
    MenuCategoryUpdate,
    MenuItemCreate,
    MenuItemRead,
    MenuItemUpdate,
    PaginatedResponse,
    ServingHours,
)
from app.services import events, media

router = APIRouter()

_edit = [Depends(require(Perm.EDIT_MENU))]
# Staff of the restaurant; guests read the menu via /api/guest/{slug}/menu
_member = [Depends(require(Perm.ORDERS_VIEW))]


# ===================================================================
# Helpers
# ===================================================================
async def _paginate(db: AsyncSession, stmt, total_stmt, page: int, page_size: int):
    total = (await db.execute(total_stmt)).scalar() or 0
    pages = max(1, -(-total // page_size))  # ceil division
    result = await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))
    return result.scalars().all(), total, pages


def _image_url(actor: Principal, url: str) -> str:
    try:
        return media.check_image_url(url, actor.tenant.id)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=f"image_url: {e}") from e


def _check_station(actor: Principal, station: str) -> None:
    codes = {st.code for st in actor.config.settings.stations}
    if station not in codes:
        known = ", ".join(sorted(codes))
        raise HTTPException(status_code=400, detail=f"Unknown station '{station}'. Stations: {known}")


def _hours_only_in_hotels(body: ServingHours, actor: Principal) -> None:
    if body.available_from and not is_hotel(actor.tenant):
        raise HTTPException(status_code=400, detail="not_a_hotel")  # restaurants' guests wouldn't see them


# ===================================================================
# Categories
# ===================================================================
@router.get(
    "/categories",
    dependencies=_member,
    response_model=list[MenuCategoryRead],
    summary="List all menu categories",
)
async def list_categories(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(MenuCategory).order_by(MenuCategory.sort_order))
    return result.scalars().all()


@router.post(
    "/categories",
    response_model=MenuCategoryRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=_edit,
    summary="Create a menu category",
)
async def create_category(
    body: MenuCategoryCreate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.EDIT_MENU))
):
    _hours_only_in_hotels(body, actor)
    existing = await db.execute(select(MenuCategory).where(MenuCategory.name == body.name))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Category name already exists")
    cat = MenuCategory(**body.model_dump())
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    return cat


@router.get(
    "/categories/{category_id}",
    dependencies=_member,
    response_model=MenuCategoryReadWithItems,
    summary="Get a category with its items",
)
async def get_category(category_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(MenuCategory).where(MenuCategory.id == category_id))
    cat = result.scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    return cat


@router.patch(
    "/categories/{category_id}",
    response_model=MenuCategoryRead,
    dependencies=_edit,
    summary="Update a menu category",
)
async def update_category(
    category_id: str,
    body: MenuCategoryUpdate,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.EDIT_MENU)),
):
    _hours_only_in_hotels(body, actor)
    result = await db.execute(select(MenuCategory).where(MenuCategory.id == category_id))
    cat = result.scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    changes = body.model_dump(exclude_unset=True)
    if {"available_from", "available_to"} & changes.keys():  # the two only ever change together
        changes |= {"available_from": body.available_from, "available_to": body.available_to}
    for field, value in changes.items():
        setattr(cat, field, value)
    events.record(db, {"event": "menu_changed", "category_id": cat.id})
    await events.commit_and_publish(db)
    await db.refresh(cat)
    return cat


@router.delete(
    "/categories/{category_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=_edit,
    summary="Delete a category (cascades to items)",
)
async def delete_category(category_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(MenuCategory).where(MenuCategory.id == category_id))
    cat = result.scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    ordered = select(OrderItem.id).where(
        OrderItem.menu_item_id.in_(select(MenuItem.id).where(MenuItem.category_id == category_id))
    )
    if (await db.execute(ordered.limit(1))).first():
        # Its items are on bills and in reports: they would go with it
        raise HTTPException(status_code=409, detail="Items in this category have been ordered – hide them instead")
    await db.delete(cat)
    events.record(db, {"event": "menu_changed", "category_id": category_id})
    await events.commit_and_publish(db)


class MenuOrder(BaseModel):
    """The new order, top to bottom. Each list is optional; ids must all be this restaurant's."""

    categories: list[str] | None = Field(default=None, max_length=500)
    items: list[str] | None = Field(default=None, max_length=2000)


@router.put(
    "/order",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=_edit,
    summary="Reorder categories and/or items in one go (drag and drop)",
)
async def reorder(body: MenuOrder, db: AsyncSession = Depends(get_db)):
    # All or nothing: an unknown id (deleted meanwhile, or another restaurant's) changes nothing
    for model, ids in ((MenuCategory, body.categories), (MenuItem, body.items)):
        if not ids:
            continue
        if len(set(ids)) != len(ids):
            raise HTTPException(status_code=400, detail="Duplicate ids")
        rows = {r.id: r for r in (await db.execute(select(model).where(model.id.in_(ids)))).scalars()}
        if len(rows) != len(ids):
            raise HTTPException(status_code=404, detail="Menu entry not found")
        for n, row_id in enumerate(ids):
            rows[row_id].sort_order = n
    if body.categories or body.items:
        events.record(db, {"event": "menu_changed"})
        await events.commit_and_publish(db)


# ===================================================================
# Items
# ===================================================================
@router.get(
    "/items",
    dependencies=_member,
    response_model=PaginatedResponse[MenuItemRead],
    summary="List menu items (paginated, filterable)",
)
async def list_items(
    db: AsyncSession = Depends(get_db),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    category_id: str | None = None,
    available: bool | None = None,
    q: str | None = None,
):
    base = select(MenuItem)
    count_base = select(func.count(MenuItem.id))

    if category_id:
        base = base.where(MenuItem.category_id == category_id)
        count_base = count_base.where(MenuItem.category_id == category_id)
    if available is not None:
        base = base.where(MenuItem.available == available)
        count_base = count_base.where(MenuItem.available == available)
    if q:
        like = f"%{q}%"
        base = base.where(MenuItem.name.ilike(like))
        count_base = count_base.where(MenuItem.name.ilike(like))

    base = base.order_by(MenuItem.sort_order, MenuItem.name)
    rows, total, pages = await _paginate(db, base, count_base, page, page_size)
    return PaginatedResponse(items=rows, total=total, page=page, page_size=page_size, pages=pages)


@router.post(
    "/items",
    response_model=MenuItemRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=_edit,
    summary="Create a menu item",
)
async def create_item(
    body: MenuItemCreate, db: AsyncSession = Depends(get_db), actor: Principal = Depends(require(Perm.EDIT_MENU))
):
    # Validate category exists
    cat = await db.get(MenuCategory, body.category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    _check_station(actor, body.station)
    body.image_url = _image_url(actor, body.image_url)
    item = MenuItem(**body.model_dump())
    if not item.available:
        item.sold_out_at = datetime.now(timezone.utc)
    db.add(item)
    await db.flush()
    events.record(db, {"event": "menu_changed", "item_id": item.id})
    await events.commit_and_publish(db)
    await db.refresh(item)
    return item


@router.get(
    "/items/{item_id}",
    dependencies=_member,
    response_model=MenuItemRead,
    summary="Get a single menu item",
)
async def get_item(item_id: str, db: AsyncSession = Depends(get_db)):
    item = await db.get(MenuItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")
    return item


@router.patch(
    "/items/{item_id}",
    response_model=MenuItemRead,
    dependencies=_edit,
    summary="Update a menu item",
)
async def update_item(
    item_id: str,
    body: MenuItemUpdate,
    db: AsyncSession = Depends(get_db),
    actor: Principal = Depends(require(Perm.EDIT_MENU)),
):
    item = await db.get(MenuItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")
    updates = body.model_dump(exclude_unset=True)
    if updates.get("station") is not None and updates["station"] != item.station:
        _check_station(actor, updates["station"])
    if updates.get("image_url") is not None:
        updates["image_url"] = _image_url(actor, updates["image_url"])
    if "available" in updates and updates["available"] != item.available:
        item.sold_out_at = None if updates["available"] else datetime.now(timezone.utc)
    if "category_id" in updates:
        cat = await db.get(MenuCategory, updates["category_id"])
        if not cat:
            raise HTTPException(status_code=404, detail="Category not found")
    for field, value in updates.items():
        setattr(item, field, value)
    # Tablets refresh their menu (sold out, price, photo) as soon as this arrives
    events.record(db, {"event": "menu_changed", "item_id": item.id})
    await events.commit_and_publish(db)
    await db.refresh(item)
    return item


@router.delete(
    "/items/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=_edit,
    summary="Delete a menu item",
)
async def delete_item(item_id: str, db: AsyncSession = Depends(get_db)):
    item = await db.get(MenuItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")
    if (await db.execute(select(OrderItem.id).where(OrderItem.menu_item_id == item_id).limit(1))).first():
        # Bills and reports point at it: hide it instead
        raise HTTPException(status_code=409, detail="This item has been ordered – mark it unavailable instead")
    await db.delete(item)
    events.record(db, {"event": "menu_changed", "item_id": item_id})
    await events.commit_and_publish(db)


class Availability(BaseModel):
    available: bool


@router.put(
    "/items/{item_id}/availability",
    response_model=MenuItemRead,
    dependencies=[Depends(require(Perm.TOGGLE_SOLD_OUT))],
    summary="Mark an item sold out / available again (kitchen and managers)",
)
async def set_availability(item_id: str, body: Availability, db: AsyncSession = Depends(get_db)):
    item = await db.get(MenuItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")
    if item.available != body.available:
        item.sold_out_at = None if body.available else datetime.now(timezone.utc)
    item.available = body.available
    events.record(db, {"event": "menu_changed", "item_id": item.id})
    await events.commit_and_publish(db)
    await db.refresh(item)
    return item
