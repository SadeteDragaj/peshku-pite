


"""FastAPI application entry-point with CORS, routers, and WebSocket mount."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import analytics, auth, guest, inventory, manager, menu, orders, tables, waiter, ws
from app.core.config import settings
from app.core.tenant import TenantContextMiddleware
from app.db.session import engine

# Ensure all models are imported so Base.metadata is complete
import app.models  # noqa: F401


OPENAPI_TAGS = [
    {"name": "auth", "description": "Authentication: login, token refresh, whoami"},
    {"name": "menu", "description": "Menu categories & items CRUD"},
    {"name": "orders", "description": "Order placement, listing & status management"},
    {"name": "waiter", "description": "Waiter dashboard: table overview, transfer, split, close"},
    {"name": "inventory", "description": "Inventory items, stock transactions, ingredient linkage"},
    {"name": "analytics", "description": "Sales analytics, daily summaries, top items"},
    {"name": "tables", "description": "Restaurant table management"},
    {"name": "manager", "description": "Manager board: daily sales, staff, table assignment, reviews"},
    {"name": "guest", "description": "Table tablet: menu, orders, tab, service requests, feedback"},
    {"name": "websocket", "description": "Real-time order event stream"},
]


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Schema is managed by Alembic only: `alembic upgrade head`
    yield
    await engine.dispose()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="0.1.0",
    lifespan=lifespan,
    openapi_tags=OPENAPI_TAGS,
)

app.add_middleware(TenantContextMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# REST routers
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(menu.router, prefix="/api/menu", tags=["menu"])
app.include_router(orders.router, prefix="/api/orders", tags=["orders"])
app.include_router(waiter.router, prefix="/api/waiter", tags=["waiter"])
app.include_router(inventory.router, prefix="/api/inventory", tags=["inventory"])
app.include_router(analytics.router, prefix="/api/analytics", tags=["analytics"])
app.include_router(tables.router, prefix="/api/tables", tags=["tables"])
# Guests: /api/guest/{slug}/… – plus the pre-tenancy /api/guest/… for tablets still running an
# old bundle (resolves to settings.LEGACY_TENANT_SLUG). Slug routes first.
app.include_router(guest.router, prefix="/api/guest/{slug}", tags=["guest"])
app.include_router(guest.router, prefix="/api/guest", tags=["guest"], include_in_schema=False)
app.include_router(manager.router, prefix="/api/manager", tags=["manager"])

# WebSocket
app.include_router(ws.router, prefix="/ws", tags=["websocket"])
