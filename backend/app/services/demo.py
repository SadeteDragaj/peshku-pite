"""The sales demo: "Tablio Demo Restaurant" (slug ``tablio-demo``, opened at ``/demo``).

A modern Mediterranean grill in Prishtina with an Albanian menu, 14 tables in two zones, one
demo login per role and 30 days of realistic history (lunch and dinner peaks, busier weekends,
ratings, bills), so every board, report and chart looks alive. A few tables are busy *right
now*; table 7 is free for the guided tour.

* ``ensure_demo`` creates it when missing (on start-up and from the CLI).
* ``reset_demo`` wipes the demo restaurant's own rows and builds it again around "now". It
  refuses any restaurant that isn't ``is_demo`` and runs inside the demo's tenant scope, so the
  central isolation guards make it impossible to touch another restaurant.
* ``scheduler`` resets it every night at ``DEMO_RESET_HOUR`` (demo's local time); one run per
  night even with several backend processes (row lock + date check).
* ``copy_menu`` copies the demo's categories and dishes into another restaurant – the
  super-admin's "Create restaurant from demo".

Demo restaurants are never billed and never send email (``is_demo``).

CLI (from backend/): ``python -m app.services.demo seed`` · ``python -m app.services.demo reset``
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import random
import secrets
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import hash_password
from app.core.tenant import TenantContext, system_scope, tenant_scope
from app.models.event import Event
from app.models.inventory import InventoryItem, InventoryTransaction, MenuItemIngredient
from app.models.menu import MenuCategory, MenuItem
from app.models.order import Order, OrderItem, OrderStatus
from app.models.payment import Payment
from app.models.service import Feedback, RequestKind, RequestStatus, ServiceRequest, TabClosure
from app.models.table import Table, new_session_id
from app.models.tenant import AuditLog, Branch, Device, Invite, Membership, Restaurant, RestaurantStatus, Zone
from app.models.user import User
from app.services import events

log = logging.getLogger("tablio.demo")

DEMO_SLUG = "tablio-demo"
DEMO_NAME = "Tablio Demo Restaurant"
TZ = "Europe/Tirane"

BRANDING = {
    "display_name": DEMO_NAME,
    "tagline": "Grill mesdhetar në Prishtinë",
    "address": "Rruga e Dëshmorëve 12, Prishtinë",
    "accent": "#C8F135",
    "font": "sora",
    "intro": {
        "sq": "Grill mesdhetar në Prishtinë. Mëngjes, pica nga furra me dru dhe mish në zgarë.",
        "en": "A Mediterranean grill in Prishtina. Breakfast, wood-fired pizza and meat from the grill.",
    },
    "about": {
        "sq": "Kuzhinë e hapur, produkte nga tregu i qytetit dhe zgara me qymyr druri që nga ora 8 e mëngjesit.",
        "en": "An open kitchen, produce from the city market and a charcoal grill from 8 in the morning.",
    },
    "hours": {"sq": "Çdo ditë 08:00–23:00", "en": "Every day 08:00–23:00"},
    "highlights": {"sq": "Pica nga furra me dru · Zgarë me qymyr", "en": "Wood-fired pizza · Charcoal grill"},
}


# --------------------------------------------------------------------------- staff
@dataclass(frozen=True)
class DemoPerson:
    key: str
    role: str
    full_name: str
    login: bool  # one demo login per role; the extra waiters only appear in the history

    @property
    def email(self) -> str:
        return f"{self.key}@demo.tablio.app"


STAFF = (
    DemoPerson("owner", "owner", "Arben Krasniqi", True),
    DemoPerson("manager", "manager", "Vesa Gashi", True),
    DemoPerson("waiter", "waiter", "Drin Berisha", True),
    DemoPerson("kitchen", "kitchen", "Besnik Shala", True),
    DemoPerson("era", "waiter", "Era Hoxha", False),
    DemoPerson("luan", "waiter", "Luan Morina", False),
)
LOGIN_ROLES = tuple(p.role for p in STAFF if p.login)


# --------------------------------------------------------------------------- menu
def _i(name, name_en, desc, desc_en, price, allergens=(), *, popular=False, signature=False, alcohol=False, weight=3):
    return {
        "name": name,
        "name_en": name_en,
        "description": desc,
        "description_en": desc_en,
        "price": price,
        "allergens": list(allergens),
        "is_popular": popular,
        "is_signature": signature,
        "is_alcoholic": alcohol,
        "_weight": weight,  # how often it is ordered in the generated history
    }


MENU: list[dict] = [
    {
        "name": "Mëngjes",
        "name_en": "Breakfast",
        "meal": "breakfast",
        "items": [
            _i(
                "Mëngjes tradicional",
                "Traditional breakfast",
                "Vezë syze, djathë i bardhë, kajmak, ullinj, domate dhe bukë e pjekur në furrë.",
                "Fried eggs, white cheese, kajmak, olives, tomatoes and oven-baked bread.",
                6.50,
                ("eggs", "dairy", "gluten"),
                popular=True,
                weight=6,
            ),
            _i(
                "Omëletë me perime",
                "Vegetable omelette",
                "Tri vezë, speca, kërpudha, spinaq dhe djathë kaçkavall.",
                "Three eggs, peppers, mushrooms, spinach and kashkaval cheese.",
                4.50,
                ("eggs", "dairy", "vegetarian", "gluten_free"),
                weight=4,
            ),
            _i(
                "Vezë me sallam viçi",
                "Eggs with beef salami",
                "Vezë të skuqura me sallam viçi të tymosur, bukë e thekur.",
                "Fried eggs with smoked beef salami, toasted bread.",
                4.00,
                ("eggs", "gluten"),
                weight=3,
            ),
            _i(
                "Tost me avokado dhe vezë",
                "Avocado toast with egg",
                "Bukë me brumë kosi, avokado, vezë e ziere butë dhe fara susami.",
                "Sourdough, avocado, soft-boiled egg and sesame seeds.",
                5.50,
                ("gluten", "eggs", "sesame", "vegetarian"),
                weight=3,
            ),
            _i(
                "Petulla me djathë e mjaltë",
                "Fritters with cheese and honey",
                "Petulla të freskëta me djathë të bardhë dhe mjaltë mali.",
                "Fresh fritters with white cheese and mountain honey.",
                3.50,
                ("gluten", "eggs", "dairy", "vegetarian"),
                weight=3,
            ),
        ],
    },
    {
        "name": "Sallata",
        "name_en": "Salads",
        "meal": "main",
        "items": [
            _i(
                "Sallatë mesdhetare",
                "Mediterranean salad",
                "Domate, kastravec, ullinj, djathë feta, qepë e kuqe dhe vaj ulliri.",
                "Tomato, cucumber, olives, feta, red onion and olive oil.",
                5.50,
                ("dairy", "vegetarian", "gluten_free"),
                popular=True,
                weight=6,
            ),
            _i(
                "Sallatë Cezar me pulë",
                "Chicken Caesar salad",
                "Marule, pulë në zgarë, krutona, parmixhan dhe salcë Cezar.",
                "Romaine, grilled chicken, croutons, parmesan and Caesar dressing.",
                6.50,
                ("gluten", "eggs", "dairy", "fish", "mustard"),
                weight=4,
            ),
            _i(
                "Sallatë shope",
                "Shopska salad",
                "Domate, kastravec, speca të pjekur dhe djathë i bardhë i grirë.",
                "Tomato, cucumber, roasted peppers and grated white cheese.",
                4.00,
                ("dairy", "vegetarian", "gluten_free"),
                weight=5,
            ),
            _i(
                "Sallatë me ton",
                "Tuna salad",
                "Ton, vezë, misër, fasule të gjelbra dhe ullinj.",
                "Tuna, egg, sweetcorn, green beans and olives.",
                6.00,
                ("fish", "eggs", "gluten_free"),
                weight=2,
            ),
            _i(
                "Rukola me parmixhan",
                "Rocket with parmesan",
                "Rukola, domate qershi, parmixhan dhe arra pishe të thekura.",
                "Rocket, cherry tomatoes, parmesan and toasted pine nuts.",
                5.50,
                ("dairy", "nuts", "vegetarian", "gluten_free"),
                weight=2,
            ),
        ],
    },
    {
        "name": "Pica",
        "name_en": "Pizza",
        "meal": "main",
        "items": [
            _i(
                "Pica Margarita",
                "Pizza Margherita",
                "Salcë domatesh, mocarela fior di latte dhe borzilok i freskët.",
                "Tomato sauce, fior di latte mozzarella and fresh basil.",
                7.00,
                ("gluten", "dairy", "vegetarian"),
                popular=True,
                weight=7,
            ),
            _i(
                "Pica Proshuto",
                "Pizza Prosciutto",
                "Mocarela, proshutë viçi, kërpudha dhe ullinj.",
                "Mozzarella, beef prosciutto, mushrooms and olives.",
                8.50,
                ("gluten", "dairy"),
                weight=5,
            ),
            _i(
                "Pica Kapriçoza",
                "Pizza Capricciosa",
                "Mocarela, sallam, kërpudha, angjinare, ullinj dhe vezë.",
                "Mozzarella, salami, mushrooms, artichokes, olives and egg.",
                9.00,
                ("gluten", "dairy", "eggs"),
                weight=4,
            ),
            _i(
                "Pica Diavola",
                "Pizza Diavola",
                "Mocarela, sallam pikant, spec djegës dhe vaj ulliri me spec.",
                "Mozzarella, spicy salami, chilli and chilli olive oil.",
                8.50,
                ("gluten", "dairy", "spicy"),
                weight=4,
            ),
            _i(
                "Pica me fruta deti",
                "Seafood pizza",
                "Karkaleca, kallamarë, midhje, hudhër dhe majdanoz.",
                "Prawns, squid, mussels, garlic and parsley.",
                11.00,
                ("gluten", "dairy", "crustaceans", "molluscs"),
                signature=True,
                weight=3,
            ),
            _i(
                "Pica vegjetariane",
                "Vegetarian pizza",
                "Kungull i njomë, patëllxhan, speca, kërpudha dhe mocarela.",
                "Courgette, aubergine, peppers, mushrooms and mozzarella.",
                8.00,
                ("gluten", "dairy", "vegetarian"),
                weight=3,
            ),
        ],
    },
    {
        "name": "Zgara",
        "name_en": "Grill",
        "meal": "main",
        "items": [
            _i(
                "Fileto pule në zgarë",
                "Grilled chicken fillet",
                "Pulë e marinuar me limon e barishte, garniturë sipas dëshirës.",
                "Chicken marinated in lemon and herbs, side of your choice.",
                8.50,
                ("gluten_free",),
                popular=True,
                weight=7,
            ),
            _i(
                "Qebapa (10 copë)",
                "Qebapa (10 pieces)",
                "Qebapa viçi, qepë, kajmak dhe bukë e pjekur.",
                "Beef qebapa, onion, kajmak and baked bread.",
                6.00,
                ("dairy", "gluten"),
                popular=True,
                weight=8,
            ),
            _i(
                "Pleskavicë me kajmak",
                "Pljeskavica with kajmak",
                "Pleskavicë viçi 250 g, kajmak dhe patate.",
                "250 g beef pljeskavica, kajmak and fries.",
                7.00,
                ("dairy",),
                weight=5,
            ),
            _i(
                "Bërxollë viçi",
                "Beef T-bone",
                "Bërxollë 350 g, perime në zgarë.",
                "350 g T-bone, grilled vegetables.",
                14.00,
                ("gluten_free",),
                signature=True,
                weight=2,
            ),
            _i(
                "Mix zgare për 2",
                "Mixed grill for 2",
                "Qebapa, pulë, pleskavicë, suxhuk, patate dhe sallatë.",
                "Qebapa, chicken, pljeskavica, sujuk, fries and salad.",
                19.00,
                ("dairy", "gluten"),
                signature=True,
                weight=4,
            ),
            _i(
                "Krahë pule pikante",
                "Spicy chicken wings",
                "Krahë të marinuar, salcë kosi me hudhër.",
                "Marinated wings, garlic sour-cream dip.",
                6.50,
                ("dairy", "spicy"),
                weight=4,
            ),
            _i(
                "Brinjë qengji",
                "Lamb chops",
                "Brinjë qengji me rozmarinë, patate të pjekura.",
                "Lamb chops with rosemary, roast potatoes.",
                13.50,
                ("gluten_free",),
                weight=2,
            ),
        ],
    },
    {
        "name": "Peshk",
        "name_en": "Fish",
        "meal": "main",
        "items": [
            _i(
                "Levrek në zgarë",
                "Grilled sea bass",
                "Levrek i plotë, perime të ziera dhe salcë limoni.",
                "Whole sea bass, steamed vegetables and lemon sauce.",
                13.00,
                ("fish", "gluten_free"),
                popular=True,
                weight=4,
            ),
            _i(
                "Troftë e Rugovës",
                "Rugova trout",
                "Troftë nga lumi, e pjekur me gjalpë e bajame.",
                "River trout baked with butter and almonds.",
                10.50,
                ("fish", "dairy", "nuts"),
                signature=True,
                weight=3,
            ),
            _i(
                "Kallamarë të skuqur",
                "Fried calamari",
                "Kallamarë të skuqur me majonezë limoni.",
                "Fried calamari with lemon mayonnaise.",
                9.50,
                ("molluscs", "gluten", "eggs"),
                weight=4,
            ),
            _i(
                "Karkaleca me hudhër",
                "Garlic prawns",
                "Karkaleca në tavë me hudhër, verë të bardhë dhe gjalpë.",
                "Prawns in a pan with garlic, white wine and butter.",
                12.50,
                ("crustaceans", "dairy", "sulphites"),
                weight=3,
            ),
            _i(
                "Midhje me verë të bardhë",
                "Mussels in white wine",
                "Midhje me verë, hudhër, selino dhe bukë e thekur.",
                "Mussels with wine, garlic, celery and toasted bread.",
                11.00,
                ("molluscs", "sulphites", "celery", "gluten"),
                weight=2,
            ),
        ],
    },
    {
        "name": "Ëmbëlsira",
        "name_en": "Desserts",
        "meal": "dessert",
        "items": [
            _i(
                "Trileçe",
                "Tres leches",
                "Pandispanjë me tri lloje qumështi dhe karamel.",
                "Sponge cake soaked in three milks with caramel.",
                3.50,
                ("dairy", "eggs", "gluten"),
                popular=True,
                weight=6,
            ),
            _i(
                "Bakllava",
                "Baklava",
                "Bakllava me arra dhe sherbet, e bërë në shtëpi.",
                "Home-made baklava with walnuts and syrup.",
                3.00,
                ("gluten", "nuts"),
                weight=4,
            ),
            _i(
                "Tiramisu",
                "Tiramisu",
                "Maskarpone, kafe espreso dhe kakao.",
                "Mascarpone, espresso and cocoa.",
                4.00,
                ("dairy", "eggs", "gluten"),
                weight=4,
            ),
            _i(
                "Sufle me çokollatë",
                "Chocolate soufflé",
                "Sufle e ngrohtë me zemër çokollate dhe akullore vanilje.",
                "Warm soufflé with a molten centre and vanilla ice cream.",
                4.50,
                ("dairy", "eggs", "gluten"),
                weight=3,
            ),
            _i(
                "Akullore (2 topa)",
                "Ice cream (2 scoops)",
                "Vanilje, çokollatë, fëstëk ose limon.",
                "Vanilla, chocolate, pistachio or lemon.",
                2.50,
                ("dairy", "nuts"),
                weight=2,
            ),
        ],
    },
    {
        "name": "Pije",
        "name_en": "Drinks",
        "meal": "drink",
        "station": "bar",
        "items": [
            _i(
                "Limonadë shtëpie",
                "Home-made lemonade",
                "Limon i shtrydhur, nenexhik dhe mjaltë.",
                "Fresh lemon, mint and honey.",
                2.50,
                ("vegan", "gluten_free"),
                popular=True,
                weight=7,
            ),
            _i(
                "Ujë mineral 0,5 l",
                "Mineral water 0.5 l",
                "Ujë mineral me ose pa gaz.",
                "Still or sparkling.",
                1.00,
                ("vegan", "gluten_free"),
                weight=8,
            ),
            _i(
                "Pije e gazuar 0,33 l",
                "Soft drink 0.33 l",
                "Kola, portokall ose limon.",
                "Cola, orange or lemon.",
                1.80,
                ("vegan", "gluten_free"),
                weight=5,
            ),
            _i(
                "Lëng portokalli i shtrydhur",
                "Fresh orange juice",
                "Portokaj të shtrydhur në çast.",
                "Squeezed to order.",
                2.80,
                ("vegan", "gluten_free"),
                weight=3,
            ),
            _i(
                "Espreso",
                "Espresso",
                "Kafe espreso e dyfishtë.",
                "Double espresso.",
                1.20,
                ("vegan", "gluten_free"),
                weight=5,
            ),
            _i(
                "Makiato",
                "Macchiato",
                "Espreso me shkumë qumështi.",
                "Espresso with milk foam.",
                1.50,
                ("dairy", "vegetarian", "gluten_free"),
                popular=True,
                weight=7,
            ),
            _i(
                "Çaj mali",
                "Mountain tea",
                "Çaj mali me mjaltë.",
                "Mountain tea with honey.",
                1.20,
                ("gluten_free",),
                weight=2,
            ),
            _i(
                "Birrë vendi 0,5 l",
                "Local beer 0.5 l",
                "Birrë e lehtë e freskët.",
                "Light draught beer.",
                2.50,
                ("gluten",),
                alcohol=True,
                weight=5,
            ),
            _i(
                "Verë e kuqe e shtëpisë (gotë)",
                "House red wine (glass)",
                "Vranac nga Rahoveci.",
                "Vranac from Rahovec.",
                3.50,
                ("sulphites", "vegan"),
                alcohol=True,
                weight=3,
            ),
        ],
    },
]

# Floor: Salla T1–T10, Tarraca T11–T14 – (number, seats, zone, waiter key)
TABLES = [
    (1, 4, "salla", "waiter"), (2, 4, "salla", "waiter"), (3, 2, "salla", "waiter"), (4, 6, "salla", "waiter"),
    (5, 4, "salla", "waiter"), (6, 4, "salla", "era"), (7, 4, "salla", "era"), (8, 2, "salla", "era"),
    (9, 4, "salla", "era"), (10, 8, "salla", "era"), (11, 4, "tarraca", "luan"), (12, 4, "tarraca", "luan"),
    (13, 4, "tarraca", "luan"), (14, 6, "tarraca", "luan"),
]  # fmt: skip
ZONES = {"salla": "Salla", "tarraca": "Tarraca"}

# Rows of the demo restaurant that a reset removes, children before parents
_RESET_ORDER = (
    OrderItem, Payment, Order, Feedback, ServiceRequest, TabClosure, Event,
    MenuItemIngredient, InventoryTransaction, InventoryItem, MenuItem, MenuCategory,
    Device, Invite, AuditLog, Table, Zone,
)  # fmt: skip


# --------------------------------------------------------------------------- helpers
def _stable_id(*parts: str) -> str:
    """Same id on every reset (people, branch): tokens and links of open demo tabs keep working."""
    return str(uuid.UUID(hashlib.sha256("tablio-demo:".encode() + ":".join(parts).encode()).hexdigest()[:32]))


DEMO_ID = _stable_id("restaurant")
BRANCH_ID = _stable_id("branch")


def ctx_for(restaurant: Restaurant) -> TenantContext:
    return TenantContext(
        restaurant_id=restaurant.id, slug=restaurant.slug, timezone=restaurant.timezone, default_branch_id=BRANCH_ID
    )


async def get_demo(db: AsyncSession) -> Restaurant | None:
    return (await db.execute(select(Restaurant).where(Restaurant.slug == DEMO_SLUG))).scalar_one_or_none()


def person_id(key: str) -> str:
    return _stable_id("user", key)


# --------------------------------------------------------------------------- build
async def ensure_demo(db: AsyncSession, *, now: datetime | None = None, days: int | None = None) -> Restaurant:
    """The demo restaurant, created (with its history) when it doesn't exist yet."""
    restaurant = await get_demo(db)
    if restaurant is not None:
        return restaurant
    restaurant = Restaurant(
        id=DEMO_ID,
        name=DEMO_NAME,
        slug=DEMO_SLUG,
        status=RestaurantStatus.ACTIVE,
        plan="pro",
        is_demo=True,
        timezone=TZ,
        currency="EUR",
        default_language="sq",
    )
    db.add(restaurant)
    await db.flush()
    with tenant_scope(ctx_for(restaurant)):
        db.add(Branch(id=BRANCH_ID, name=DEMO_NAME, slug="main", address=BRANDING["address"]))
        await db.flush()
    await reset_demo(db, restaurant, now=now, days=days)
    return restaurant


async def reset_demo(
    db: AsyncSession, restaurant: Restaurant, *, now: datetime | None = None, days: int | None = None
) -> dict:
    """Wipe and rebuild the demo restaurant around *now*. Commits. Only ever a demo restaurant."""
    if not restaurant.is_demo:
        raise ValueError("Only the demo restaurant can be reset")
    now = now or datetime.now(timezone.utc)
    days = settings.DEMO_HISTORY_DAYS if days is None else days
    with tenant_scope(ctx_for(restaurant)):
        for model in _RESET_ORDER:  # tenant-filtered: only the demo's rows
            await db.execute(delete(model).execution_options(synchronize_session=False))
        restaurant.name = DEMO_NAME
        restaurant.status = RestaurantStatus.ACTIVE
        restaurant.plan = "pro"
        restaurant.trial_ends_at = None
        restaurant.live_at = now - timedelta(days=days + 30)
        restaurant.branding = dict(BRANDING)
        restaurant.settings = {"demo": {"reset_at": now.isoformat()}}
        branch = await db.get(Branch, BRANCH_ID)
        if branch is not None:
            branch.active, branch.ordering_paused = True, False
        people = await _people(db)
        menu = await _menu(db)
        tables = await _floor(db, people)
        counts = _history(db, restaurant, people, menu, tables, now, days)
        events.record(db, {"event": "demo_reset"})  # open demo screens reload
        await events.commit_and_publish(db)
    log.info("demo reset", extra={"orders": counts["orders"], "days": days})
    return {"reset_at": now, **counts}


async def _people(db: AsyncSession) -> dict[str, User]:
    """The demo staff, restored to how they started (names, roles, active, no usable password)."""
    people: dict[str, User] = {}
    for p in STAFF:
        with system_scope():  # users are global; these ids belong to the demo only
            user = await db.get(User, person_id(p.key))
        if user is None:
            user = User(id=person_id(p.key), email=p.email, role=p.role, hashed_password="")
            db.add(user)
        user.full_name, user.active, user.is_superadmin = p.full_name, True, False
        # Nobody signs in with a password: the demo hands out tokens per role (/api/demo/login)
        user.hashed_password = hash_password(secrets.token_urlsafe(24))
        people[p.key] = user
    await db.flush()
    members = {m.user_id: m for m in (await db.execute(select(Membership))).scalars()}
    keep = {person_id(p.key) for p in STAFF}
    for p in STAFF:
        m = members.get(person_id(p.key))
        if m is None:
            db.add(Membership(user_id=person_id(p.key), role=p.role))
        else:
            m.role, m.active, m.branch_ids, m.last_seen_at = p.role, True, [], None
    for user_id, m in members.items():
        if user_id not in keep:
            m.active = False  # anyone else who joined the demo
    await db.flush()
    return people


async def _menu(db: AsyncSession) -> list[tuple[MenuItem, str, int]]:
    """[(item, meal, weight)]"""
    out = []
    for ci, cat in enumerate(MENU):
        category = MenuCategory(name=cat["name"], name_en=cat["name_en"], sort_order=ci)
        db.add(category)
        await db.flush()
        for ii, data in enumerate(cat["items"]):
            fields = {k: v for k, v in data.items() if not k.startswith("_")}
            item = MenuItem(category_id=category.id, sort_order=ii, station=cat.get("station", "kitchen"), **fields)
            db.add(item)
            out.append((item, cat["meal"], data["_weight"]))
    await db.flush()
    # One sold-out dish, as on a real evening
    for item, _, _ in out:
        if item.name == "Bërxollë viçi":
            item.available = False
    return out


async def _floor(db: AsyncSession, people: dict[str, User]) -> dict[int, Table]:
    zones = {}
    for i, (key, name) in enumerate(ZONES.items()):
        zone = Zone(name=name, sort_order=i)
        db.add(zone)
        zones[key] = zone
    await db.flush()
    tables = {}
    for number, seats, zone, waiter in TABLES:
        table = Table(number=number, seats=seats, zone_id=zones[zone].id, assigned_waiter_id=people[waiter].id)
        db.add(table)
        tables[number] = table
    await db.flush()
    return tables


# --------------------------------------------------------------------------- history
_BUSY = {0: 28, 1: 30, 2: 32, 3: 36, 4: 48, 5: 55, 6: 44}  # tables served per weekday (Mon = 0)
_COMMENTS = [
    "Qebapat më të mira në Prishtinë!",
    "Shërbim i shpejtë, porosia me tablet shumë e lehtë.",
    "Pica shumë e mirë, do të kthehemi.",
    "Atmosferë e këndshme në tarracë.",
    "Levreku ishte i freskët.",
    "Pak pritje në orën e drekës, por ia vlente.",
]


def _weighted(rng: random.Random, menu: list[tuple[MenuItem, str, int]], meals: tuple[str, ...]) -> MenuItem:
    pool = [(item, w) for item, meal, w in menu if meal in meals and item.available]
    return rng.choices([p[0] for p in pool], weights=[p[1] for p in pool])[0]


def _session_start(rng: random.Random, day: date, tz: ZoneInfo) -> tuple[datetime, str]:
    slot = rng.choices(["breakfast", "lunch", "dinner"], weights=[2, 3.5, 4.5])[0]
    lo, hi = {"breakfast": (8.0, 11.0), "lunch": (12.0, 15.5), "dinner": (18.0, 22.5)}[slot]
    hour = rng.triangular(lo, hi, (lo + hi) / 2)
    local = datetime.combine(day, time(0), tzinfo=tz) + timedelta(hours=hour)
    return local.astimezone(timezone.utc), slot


def _order(
    db: AsyncSession,
    rng: random.Random,
    table: Table,
    session: str,
    waiter: str,
    items: list[MenuItem],
    at: datetime,
    status: str,
) -> float:
    order = Order(table_id=table.id, session_id=session, status=status, waiter_id=waiter, created_at=at, updated_at=at)
    total = 0.0
    counts: dict[str, int] = {}
    for item in items:
        counts[item.id] = counts.get(item.id, 0) + 1
    by_id = {i.id: i for i in items}
    cook = timedelta(minutes=rng.uniform(7, 19))
    for item_id, qty in counts.items():
        item = by_id[item_id]
        sub = round(item.price * qty, 2)
        total += sub
        order.items.append(
            OrderItem(
                menu_item_id=item.id,
                name=item.name,
                station=item.station,
                quantity=qty,
                unit_price=item.price,
                subtotal=sub,
                done_at=at + cook if status in (OrderStatus.READY, OrderStatus.SERVED) else None,
            )
        )
    if status != OrderStatus.PENDING and status != OrderStatus.VOIDED:
        order.preparing_at = at + timedelta(minutes=rng.uniform(0.5, 3))
    if status in (OrderStatus.READY, OrderStatus.SERVED):
        order.ready_at = at + cook
    if status == OrderStatus.SERVED:
        order.picked_up_by = waiter
        order.picked_up_at = order.ready_at + timedelta(minutes=rng.uniform(0.5, 3))
        order.served_at = order.picked_up_at + timedelta(minutes=rng.uniform(0.3, 1.5))
    db.add(order)
    return total if status != OrderStatus.VOIDED else 0.0


def _courses(rng: random.Random, menu, slot: str, guests: int) -> tuple[list[MenuItem], list[MenuItem]]:
    """First order (food + drinks) and maybe a second (desserts, coffees, another round)."""
    first: list[MenuItem] = []
    meals = ("breakfast",) if slot == "breakfast" else ("main",)
    for _ in range(guests):
        first.append(_weighted(rng, menu, meals))
        first.append(_weighted(rng, menu, ("drink",)))
    if slot != "breakfast" and guests > 1 and rng.random() < 0.5:
        first.append(_weighted(rng, menu, ("main",)))  # something to share
    second: list[MenuItem] = []
    if rng.random() < (0.35 if slot == "breakfast" else 0.55):
        for _ in range(max(1, guests - rng.randint(0, guests))):
            second.append(_weighted(rng, menu, ("dessert", "drink") if slot != "breakfast" else ("drink",)))
    return first, second


def _history(db, restaurant, people, menu, tables, now, days) -> dict:
    rng = random.Random(f"tablio-demo-{now.date().isoformat()}")
    tz = ZoneInfo(restaurant.timezone)
    today = now.astimezone(tz).date()
    orders = 0
    table_list = list(tables.values())
    for back in range(days, -1, -1):
        day = today - timedelta(days=back)
        trend = 0.9 + 0.2 * (days - back) / max(days, 1)  # a little busier lately
        n = round(_BUSY[day.weekday()] * trend * rng.uniform(0.85, 1.15))
        for _ in range(n):
            start, slot = _session_start(rng, day, tz)
            length = timedelta(minutes=rng.uniform(35, 60) if slot == "breakfast" else rng.uniform(50, 110))
            if start + length > now - timedelta(minutes=20):
                continue  # still to come today – the live tables below cover "now"
            table = rng.choice(table_list)
            waiter = table.assigned_waiter_id
            session = new_session_id()
            guests = max(1, min(table.seats, round(rng.triangular(1, table.seats, 2))))
            first, second = _courses(rng, menu, slot, guests)
            voided = rng.random() < 0.02
            total = _order(db, rng, table, session, waiter, first, start + timedelta(minutes=rng.uniform(3, 9)),
                           OrderStatus.VOIDED if voided else OrderStatus.SERVED)  # fmt: skip
            orders += 1
            if second:
                total += _order(db, rng, table, session, waiter, second, start + length * rng.uniform(0.55, 0.75),
                                OrderStatus.SERVED)  # fmt: skip
                orders += 1
            end = start + length
            if rng.random() < 0.4:
                at = start + length * rng.uniform(0.2, 0.6)
                db.add(ServiceRequest(table_id=table.id, session_id=session, kind=RequestKind.WAITER,
                                      status=RequestStatus.DONE, created_at=at, resolved_at=at + timedelta(minutes=2),
                                      acknowledged_by=waiter, acknowledged_at=at + timedelta(minutes=1)))  # fmt: skip
            method = "cash" if rng.random() < 0.55 else "card"
            bill_at = end - timedelta(minutes=rng.uniform(4, 10))
            db.add(ServiceRequest(table_id=table.id, session_id=session, kind=RequestKind.BILL, payment_method=method,
                                  status=RequestStatus.DONE, created_at=bill_at, resolved_at=end,
                                  acknowledged_by=waiter, acknowledged_at=bill_at + timedelta(minutes=1)))  # fmt: skip
            db.add(TabClosure(table_id=table.id, session_id=session, total=round(total, 2), payment_method=method,
                              seated_at=start, closed_by=waiter, closed_at=end))  # fmt: skip
            if rng.random() < 0.35:
                rating = rng.choices([5, 4, 3, 2, 1], weights=[60, 28, 8, 3, 1])[0]
                tags = rng.sample(["fresh", "drinks", "fast", "atmosphere", "tablet"], k=rng.randint(0, 2))
                comment = rng.choice(_COMMENTS) if rating >= 4 and rng.random() < 0.3 else ""
                db.add(Feedback(table_id=table.id, session_id=session, rating=rating, tags=tags, comment=comment,
                                created_at=end - timedelta(minutes=2)))  # fmt: skip
    orders += _live_tables(db, rng, menu, tables, people, now)
    return {"orders": orders}


def _live_tables(db, rng, menu, tables, people, now) -> int:
    """Busy right now, like the design's floor: eating, waiting for food, just ordered, ready to
    pick up, asking for the bill. Table 7 stays free for the guided tour."""
    plan = {
        1: [(OrderStatus.SERVED, 48)],
        2: [(OrderStatus.SERVED, 40), (OrderStatus.PREPARING, 9)],
        3: [(OrderStatus.PENDING, 1)],
        4: [(OrderStatus.PREPARING, 6)],
        5: [(OrderStatus.SERVED, 30)],
        8: [(OrderStatus.PREPARING, 12)],
        9: [(OrderStatus.READY, 15)],
        10: [(OrderStatus.SERVED, 70), (OrderStatus.SERVED, 35)],
        12: [(OrderStatus.SERVED, 25)],
    }
    count = 0
    for number, orders in plan.items():
        table = tables[number]
        table.occupied = True
        table.session_id = new_session_id()
        guests = max(1, min(table.seats, 2 + number % 3))
        for status, minutes_ago in orders:
            first, _ = _courses(rng, menu, "dinner", guests)
            at = now - timedelta(minutes=minutes_ago)
            if status == OrderStatus.SERVED:
                at -= timedelta(minutes=15)  # ordered, cooked and served by now
            _order(db, rng, table, table.session_id, table.assigned_waiter_id, first, at, status)
            count += 1
    bill = tables[10]
    db.add(ServiceRequest(table_id=bill.id, session_id=bill.session_id, kind=RequestKind.BILL, payment_method="card",
                          status=RequestStatus.OPEN, created_at=now - timedelta(minutes=3)))  # fmt: skip
    return count


# --------------------------------------------------------------------------- "Create restaurant from demo"
async def copy_menu(db: AsyncSession, demo: Restaurant, target: TenantContext) -> int:
    """Copy the demo's categories and dishes (texts, prices, allergens, options – not photos or
    sales) into *target*. Reads in the demo's scope, writes in the target's. Returns dish count."""
    with tenant_scope(ctx_for(demo)):
        cats = (await db.execute(select(MenuCategory).order_by(MenuCategory.sort_order))).scalars().all()
        items = (await db.execute(select(MenuItem).order_by(MenuItem.sort_order))).scalars().all()
        snapshot = [
            (
                {"name": c.name, "name_en": c.name_en, "description": c.description, "sort_order": c.sort_order},
                [
                    {
                        k: getattr(i, k)
                        for k in (
                            "name",
                            "name_en",
                            "description",
                            "description_en",
                            "price",
                            "sort_order",
                            "is_popular",
                            "is_signature",
                            "is_alcoholic",
                            "station",
                            "sizes",
                            "addons",
                            "allergens",
                            "option_groups",
                        )
                    }  # fmt: skip
                    for i in items
                    if i.category_id == c.id
                ],
            )
            for c in cats
        ]
    copied = 0
    with tenant_scope(target):
        for cat_fields, item_rows in snapshot:
            cat = MenuCategory(**cat_fields)
            db.add(cat)
            await db.flush()
            for fields in item_rows:
                db.add(MenuItem(category_id=cat.id, available=True, **fields))
                copied += 1
        await db.flush()
    return copied


# --------------------------------------------------------------------------- nightly reset
def _due(restaurant: Restaurant, now: datetime) -> bool:
    local = now.astimezone(ZoneInfo(restaurant.timezone))
    if local.hour < settings.DEMO_RESET_HOUR:
        return False
    last = (restaurant.settings or {}).get("demo", {}).get("reset_at")
    if not last:
        return True
    return datetime.fromisoformat(last).astimezone(ZoneInfo(restaurant.timezone)).date() < local.date()


async def tick(session_factory, now: datetime | None = None) -> bool:
    """Create the demo if missing; reset it if tonight's reset is due. True when it reset."""
    now = now or datetime.now(timezone.utc)
    async with session_factory() as db:
        demo = await get_demo(db)
        if demo is None:
            await ensure_demo(db, now=now)
            return True
        if not _due(demo, now):
            return False
        # Lock the row so only one backend process resets (Postgres; a no-op on SQLite)
        demo = (await db.execute(select(Restaurant).where(Restaurant.id == demo.id).with_for_update())).scalar_one()
        if not _due(demo, now):
            return False
        await reset_demo(db, demo, now=now)
        return True


async def scheduler(session_factory, every: float = 600) -> None:
    """Background task: keep the demo present and reset it nightly."""
    while True:
        try:
            await tick(session_factory)
        except asyncio.CancelledError:
            raise
        except Exception:  # never let the demo take the app down
            log.exception("demo reset failed")
        await asyncio.sleep(every)


# --------------------------------------------------------------------------- CLI
async def _cli(command: str) -> None:
    from app.db.session import async_session

    async with async_session() as db:
        if command == "seed":
            r = await ensure_demo(db)
            print(f"Demo restaurant ready: /{r.slug} (open /demo)")
        elif command == "reset":
            r = await get_demo(db) or await ensure_demo(db)
            result = await reset_demo(db, r)
            print(f"Demo reset: {result['orders']} orders over {settings.DEMO_HISTORY_DAYS} days")
        else:
            raise SystemExit("usage: python -m app.services.demo seed|reset")


if __name__ == "__main__":
    import sys

    import app.models  # noqa: F401

    asyncio.run(_cli(sys.argv[1] if len(sys.argv) > 1 else "seed"))


__all__ = [
    "DEMO_SLUG",
    "LOGIN_ROLES",
    "STAFF",
    "copy_menu",
    "ensure_demo",
    "get_demo",
    "reset_demo",
    "scheduler",
    "tick",
]
