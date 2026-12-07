"""Tenant resolution: which tenant a request is for, before any endpoint runs.

``TenantResolutionMiddleware`` looks at, in order:

1. the host – ``<subdomain>.<APP_DOMAIN>``, or a tenant's own host name in ``tenants.subdomain``;
2. the ``X-Tenant`` header – the React app sends the ``/{slug}/…`` of the page it is on;
3. the URL – ``/api/guest/{slug}/…``, ``?slug=`` (``/ws/orders``, ``/api/tenant/config``), and the
   pre-tenancy ``/api/guest/…`` routes (``settings.LEGACY_TENANT_SLUG``).

Unknown tenant → 404 ``tenant_not_found``; ``is_active = false`` → 403 ``tenant_inactive``; a
host and a slug naming different tenants → 403 ``tenant_mismatch``. Otherwise the request is
bound to the tenant (``app.core.tenant.set_tenant``) and every ORM query is filtered by it.
Staff tokens carry the tenant id; ``app.core.deps.authenticate`` rejects a token for another
tenant than the one resolved here.

Lookups are cached in memory for ``TENANT_CACHE_SECONDS`` (5 min), per process. Switching a
tenant on/off from the console clears this process's entry at once; other processes see it
within the cache time.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Callable
from urllib.parse import parse_qs

from sqlalchemy import or_, select

from app.core.config import settings
from app.core.tenant import TenantContext, set_tenant, system_scope
from app.models.tenant import Tenant

NEGATIVE_TTL = 30.0  # "no such tenant" is remembered briefly, so a new tenant shows up soon


@dataclass(frozen=True)
class TenantRef:
    """What the request pipeline needs to know about a tenant (a snapshot, not an ORM row)."""

    id: str
    slug: str
    name: str
    is_active: bool
    time_zone: str
    subdomain: str | None

    def context(self) -> TenantContext:
        return TenantContext(tenant_id=self.id, slug=self.slug, timezone=self.time_zone)


def _ref(t: Tenant) -> TenantRef:
    return TenantRef(t.id, t.slug, t.name, t.is_active, t.time_zone, t.subdomain)


class TenantCache:
    def __init__(self, ttl: float | None = None) -> None:
        self.ttl = ttl
        self._entries: dict[str, tuple[float, TenantRef | None]] = {}
        # Set by main (the app's sessions) and by the tests (their database)
        self.session_factory: Callable | None = None

    def _ttl(self) -> float:
        return self.ttl if self.ttl is not None else float(settings.TENANT_CACHE_SECONDS)

    async def _lookup(self, key: str, where) -> TenantRef | None:
        now = time.monotonic()
        hit = self._entries.get(key)
        if hit and hit[0] > now:
            return hit[1]
        if self.session_factory is None:
            from app.db.session import async_session

            self.session_factory = async_session
        async with self.session_factory() as db:
            with system_scope():  # finding the tenant is what binds the request to one
                row = (await db.execute(select(Tenant).where(where))).scalar_one_or_none()
        ref = _ref(row) if row else None
        self._entries[key] = (now + (self._ttl() if ref else min(NEGATIVE_TTL, self._ttl())), ref)
        return ref

    async def by_slug(self, slug: str) -> TenantRef | None:
        return await self._lookup(f"slug:{slug}", Tenant.slug == slug)

    async def by_id(self, tenant_id: str) -> TenantRef | None:
        return await self._lookup(f"id:{tenant_id}", Tenant.id == tenant_id)

    async def by_host(self, host: str) -> TenantRef | None:
        names = [host]
        domain = settings.APP_DOMAIN.lower().strip(".")
        if domain and host.endswith("." + domain):
            names.append(host[: -len(domain) - 1])
        return await self._lookup(f"host:{host}", or_(*(Tenant.subdomain == n for n in names)))

    def invalidate(self, *refs: TenantRef | Tenant) -> None:
        """Forget these tenants (or everything, with no arguments) – after changing them."""
        if not refs:
            self._entries.clear()
            return
        ids = {r.id for r in refs}
        slugs = {r.slug for r in refs}
        self._entries = {
            k: v
            for k, v in self._entries.items()
            if not (v[1] is not None and (v[1].id in ids or v[1].slug in slugs))
            and k not in {f"slug:{s}" for s in slugs}
        }


cache = TenantCache()


# ---------------------------------------------------------------------------
# What the request names
# ---------------------------------------------------------------------------
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "test", "backend", "testserver"}
_guest_first_segments: set[str] | None = None


def _legacy_guest_segments() -> set[str]:
    """First path segments of the guest routes (``menu``, ``tables``…): ``/api/guest/menu`` is a
    pre-tenancy route, ``/api/guest/<anything else>/…`` names a tenant."""
    global _guest_first_segments
    if _guest_first_segments is None:
        from app.api.guest import router

        _guest_first_segments = {r.path.strip("/").split("/")[0] for r in router.routes}  # type: ignore[attr-defined]
    return _guest_first_segments


def _host(scope) -> str:
    for name, value in scope.get("headers") or ():
        if name == b"host":
            return value.decode("latin-1").split(":")[0].lower()
    return ""


def _header(scope, wanted: bytes) -> str | None:
    for name, value in scope.get("headers") or ():
        if name == wanted:
            return value.decode("latin-1").strip() or None
    return None


def requested_slug(scope) -> str | None:
    """The slug a request names (header, path or query), or None."""
    named = _header(scope, b"x-tenant")
    if named:
        return named
    parts = [p for p in scope.get("path", "").split("/") if p]
    if parts[:2] == ["api", "guest"]:
        if len(parts) >= 3 and parts[2] not in _legacy_guest_segments():
            return parts[2]
        return settings.LEGACY_TENANT_SLUG
    query = parse_qs((scope.get("query_string") or b"").decode("latin-1"))
    if parts in (["ws", "orders"], ["api", "tenant", "config"]) and query.get("slug"):
        return query["slug"][0]
    if parts == ["ws", "orders"] and query.get("table"):
        return settings.LEGACY_TENANT_SLUG  # a tablet set up before multi-tenancy
    return None


async def resolve(scope) -> tuple[TenantRef | None, str | None]:
    """(tenant, error code). Both None: the request names no tenant (sign-in, platform…)."""
    host = _host(scope)
    by_host = await cache.by_host(host) if host and host not in _LOCAL_HOSTS else None
    slug = requested_slug(scope)
    if by_host is not None:
        if slug and slug != by_host.slug and _header(scope, b"x-tenant") is not None:
            return None, "tenant_mismatch"
        tenant = by_host
    elif slug:
        tenant = await cache.by_slug(slug)
        if tenant is None:
            return None, "tenant_not_found"
    else:
        return None, None
    if not tenant.is_active:
        return None, "tenant_inactive"
    return tenant, None


class TenantResolutionMiddleware:
    """Pure ASGI: resolve the tenant and bind the request to it (see the module docstring).

    Must run inside ``TenantContextMiddleware`` (which clears the context per request)."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        tenant, error = await resolve(scope)
        if error:
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 4403 if error != "tenant_not_found" else 4404})
            status = 404 if error == "tenant_not_found" else 403
            body = json.dumps({"detail": error}).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": status,
                    "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
                }
            )
            return await send({"type": "http.response.body", "body": body})
        if tenant is not None:
            scope.setdefault("state", {})["tenant"] = tenant
            set_tenant(tenant.context())
        await self.app(scope, receive, send)
