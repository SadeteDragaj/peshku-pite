"""FastAPI application entry-point with CORS, routers, and WebSocket mount."""

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

# Ensure all models are imported so Base.metadata is complete
import app.models  # noqa: F401
from app.api import (
    analytics,
    auth,
    branches,
    demo,
    devices,
    guest,
    inventory,
    invites,
    manager,
    media,
    menu,
    onboarding,
    orders,
    platform,
    reports,
    restaurant,
    tables,
    waiter,
    ws,
)
from app.api.ws import manager as realtime
from app.core.config import settings
from app.core.logging import RequestLogMiddleware, configure_logging
from app.core.tenant import TenantContextMiddleware
from app.db.session import async_session, engine
from app.services import demo as demo_service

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
    {"name": "branches", "description": "Branches: list (switcher), add, pause ordering"},
    {"name": "devices", "description": "Pair kitchen displays and table tablets with a one-time code"},
    {"name": "invites", "description": "Invite people to join the restaurant"},
    {"name": "restaurant", "description": "Owner settings: billing, branding, deletion request"},
    {"name": "onboarding", "description": "Sign up a restaurant and the owner's set-up wizard"},
    {"name": "demo", "description": "The public sales demo: roles and one-click sign-in"},
    {"name": "platform", "description": "Tablio super-admin: restaurants, metrics, plans, support access"},
    {"name": "media", "description": "Image uploads (logo, cover, dish photos), per restaurant"},
    {"name": "websocket", "description": "Real-time order event stream"},
]


configure_logging(settings.LOG_FORMAT, settings.LOG_LEVEL)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Schema is managed by Alembic only: `alembic upgrade head`
    await realtime.start(realtime.session_factory or async_session)  # only events committed from now on
    # The sales demo: created when missing, rebuilt every night
    demo_task = asyncio.create_task(demo_service.scheduler(async_session)) if settings.DEMO_ENABLED else None
    yield
    if demo_task:
        demo_task.cancel()
    await realtime.stop()
    await engine.dispose()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="0.1.0",
    lifespan=lifespan,
    openapi_tags=OPENAPI_TAGS,
)

# Innermost first: the access log is written while the request's tenant is still known
app.add_middleware(RequestLogMiddleware)
app.add_middleware(TenantContextMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "Idempotent-Replayed"],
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
app.include_router(reports.router, prefix="/api/manager", tags=["reports"])
app.include_router(branches.router, prefix="/api/branches", tags=["branches"])
app.include_router(devices.router, prefix="/api/devices", tags=["devices"])
app.include_router(invites.router, prefix="/api/invites", tags=["invites"])
app.include_router(restaurant.router, prefix="/api/restaurant", tags=["restaurant"])
app.include_router(demo.router, prefix="/api/demo", tags=["demo"])
app.include_router(onboarding.router, prefix="/api/onboarding", tags=["onboarding"])
app.include_router(platform.router, prefix="/api/platform", tags=["platform"])
app.include_router(media.router, prefix="/api/media", tags=["media"])

# WebSocket
app.include_router(ws.router, prefix="/ws", tags=["websocket"])


class MediaFiles(StaticFiles):
    """Uploaded images. Names are random and never reused, so browsers may cache them for good."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            response.headers["X-Content-Type-Options"] = "nosniff"
        return response


Path(settings.MEDIA_ROOT).mkdir(parents=True, exist_ok=True)
app.mount(settings.MEDIA_URL, MediaFiles(directory=settings.MEDIA_ROOT), name="media")
