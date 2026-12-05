"""WebSocket endpoint and connection manager for real-time order events.

Every connection must authenticate when it opens:

* staff screens:  ``/ws/orders?token=<access token>`` (any staff role), or a paired kitchen
  tablet's device token
* table tablets:  ``/ws/orders?slug=<restaurant>&table=<number>&key=<device key>``
  (no ``slug`` = settings.LEGACY_TENANT_SLUG, for tablets set up before multi-tenancy)

Every connection belongs to one restaurant and only ever receives that restaurant's events.
``broadcast()`` stamps each message with the restaurant of the current request context, so
callers can't forget it; with no restaurant in context the message is dropped.
Staff receive their restaurant's events, limited to their branches when their membership (or
device) is limited to some. A tablet only receives events about its own
table, plus ``menu_changed`` so sold-out items update live.
"""

import asyncio
import hmac
import logging
from dataclasses import dataclass

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy import select

from app.core.config import settings
from app.core.deps import get_db, tenant_context_for
from app.core.security import STAFF_ROLES, decode_token
from app.core.tenant import current_tenant
from app.models.table import Table
from app.models.tenant import Device, DeviceKind, Membership, Restaurant, RestaurantStatus
from app.models.user import User

router = APIRouter()
log = logging.getLogger(__name__)

SEND_TIMEOUT_S = 5
# Events every tablet gets, whatever table they concern
_TABLET_BROADCASTS = {"menu_changed"}


@dataclass(frozen=True)
class Subscriber:
    restaurant_id: str
    kind: str  # "staff" | "table"
    table_id: str | None = None
    branch_ids: frozenset[str] = frozenset()  # staff limited to some branches; empty = all


def event_branch_id(message: dict) -> str | None:
    for source in (message, message.get("order") or {}, message.get("request") or {}):
        if source.get("branch_id"):
            return source["branch_id"]
    return None


def event_table_id(message: dict) -> str | None:
    for source in (message, message.get("order") or {}, message.get("request") or {}):
        if source.get("table_id"):
            return source["table_id"]
    return None


def should_receive(sub: Subscriber, message: dict) -> bool:
    if message.get("restaurant_id") != sub.restaurant_id:
        return False
    if sub.kind == "staff":
        branch = event_branch_id(message)
        return not (sub.branch_ids and branch and branch not in sub.branch_ids)
    if message.get("event") in _TABLET_BROADCASTS:
        return True
    return sub.table_id is not None and event_table_id(message) == sub.table_id


class ConnectionManager:
    """In-memory WebSocket fan-out (single process)."""

    def __init__(self) -> None:
        self._connections: dict[WebSocket, Subscriber] = {}

    async def connect(self, ws: WebSocket, sub: Subscriber) -> None:
        await ws.accept()
        self._connections[ws] = sub

    def disconnect(self, ws: WebSocket) -> None:
        self._connections.pop(ws, None)

    async def _send(self, ws: WebSocket, message: dict) -> None:
        try:
            await asyncio.wait_for(ws.send_json(message), SEND_TIMEOUT_S)
        except Exception:  # noqa: BLE001 – client dropped or too slow; it resyncs on reconnect
            self.disconnect(ws)

    async def broadcast(self, message: dict) -> None:
        """Send *message* to the current restaurant's connections allowed to see it, concurrently."""
        ctx = current_tenant()
        if ctx is None:
            log.error("ws broadcast without a restaurant in context dropped: %s", message.get("event"))
            return
        message = {**message, "restaurant_id": ctx.restaurant_id}
        targets = [ws for ws, sub in list(self._connections.items()) if should_receive(sub, message)]
        if targets:
            await asyncio.gather(*(self._send(ws, message) for ws in targets))


manager = ConnectionManager()


async def _authenticate(
    ws: WebSocket, token: str | None, slug: str | None, table: int | None, key: str | None
) -> Subscriber | None:
    # Use the app's DB dependency (overridable in tests) only for the handshake,
    # so idle sockets don't each hold a pooled connection.
    factory = ws.app.dependency_overrides.get(get_db, get_db)
    gen = factory()
    db = await gen.__anext__()
    try:
        if token:
            payload = decode_token(token)
            if not payload or payload.get("type") not in ("access", "device"):
                return None
            restaurant = await db.get(Restaurant, payload.get("rid") or "")
            if restaurant is None or restaurant.slug != payload.get("rs"):
                return None
            await tenant_context_for(db, restaurant)
            if payload["type"] == "device":
                device = await db.get(Device, payload.get("did") or "")
                if device is None or device.revoked_at is not None or device.kind != DeviceKind.KITCHEN:
                    return None
                return Subscriber(restaurant_id=restaurant.id, kind="staff", branch_ids=frozenset({device.branch_id}))
            user = await db.get(User, payload.get("sub") or "")
            if user is None or not user.active:
                return None
            membership = (
                await db.execute(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True)))
            ).scalar_one_or_none()
            if membership is None or membership.role not in STAFF_ROLES:
                return None
            return Subscriber(
                restaurant_id=restaurant.id, kind="staff", branch_ids=frozenset(membership.branch_ids or ())
            )
        if table is not None and key:
            restaurant = (
                await db.execute(select(Restaurant).where(Restaurant.slug == (slug or settings.LEGACY_TENANT_SLUG)))
            ).scalar_one_or_none()
            if restaurant is None or restaurant.status == RestaurantStatus.SUSPENDED:
                return None
            await tenant_context_for(db, restaurant)
            row = (await db.execute(select(Table).where(Table.number == table))).scalar_one_or_none()
            if row is None or not hmac.compare_digest(row.device_key, key):
                return None
            return Subscriber(restaurant_id=restaurant.id, kind="table", table_id=row.id)
        return None
    finally:
        await gen.aclose()


@router.websocket("/orders")
async def orders_ws(
    websocket: WebSocket,
    token: str | None = Query(default=None),
    slug: str | None = Query(default=None),
    table: int | None = Query(default=None),
    key: str | None = Query(default=None),
):
    sub = await _authenticate(websocket, token, slug, table, key)
    if sub is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    await manager.connect(websocket, sub)
    try:
        while True:
            # Clients may send pings; we only keep the loop alive
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(websocket)
