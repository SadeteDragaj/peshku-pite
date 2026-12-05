"""Per-request tenant context.

The current restaurant lives in a ContextVar. It is set once per request by an auth/slug
dependency and read by the ORM hooks in ``app.db.tenancy``, which filter every query and
guard every write. Controllers never filter by tenant themselves.

A pure-ASGI middleware resets the context at the start of every request, so nothing can
leak from one request to the next.
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Iterator


class TenantContextMissing(RuntimeError):
    """A tenant-owned table was queried or written with no restaurant in context."""


class TenantViolation(RuntimeError):
    """A write tried to touch a row that belongs to another restaurant."""


@dataclass(frozen=True)
class TenantContext:
    restaurant_id: str
    slug: str
    timezone: str = "Europe/Tirane"
    # Branch new rows go to when the code doesn't set one (single-branch restaurants)
    default_branch_id: str | None = None
    # Branches whose rows this request sees and may write; empty = every branch.
    # The member's branches, or the one picked in the branch switcher (X-Branch).
    branch_ids: tuple[str, ...] = field(default_factory=tuple)
    # Branches the member may work in at all (which ``Branch`` rows they see); empty = every branch
    allowed_branch_ids: tuple[str, ...] = field(default_factory=tuple)


_current: ContextVar[TenantContext | None] = ContextVar("tenant", default=None)
_system: ContextVar[bool] = ContextVar("tenant_system", default=False)


def current_tenant() -> TenantContext | None:
    return _current.get()


def require_tenant() -> TenantContext:
    ctx = _current.get()
    if ctx is None:
        raise TenantContextMissing("No restaurant in context")
    return ctx


def in_system_scope() -> bool:
    return _system.get()


def set_tenant(ctx: TenantContext) -> None:
    """Bind the current request to *ctx*. Refuses to switch to a different restaurant mid-request."""
    existing = _current.get()
    if existing is not None and existing.restaurant_id != ctx.restaurant_id:
        raise TenantViolation("Request is already bound to another restaurant")
    _current.set(ctx)


@contextmanager
def tenant_scope(ctx: TenantContext) -> Iterator[TenantContext]:
    """Run a block as *ctx* (scripts, seed, tests, background jobs)."""
    token = _current.set(ctx)
    try:
        yield ctx
    finally:
        _current.reset(token)


@contextmanager
def system_scope() -> Iterator[None]:
    """Explicitly bypass tenant filtering: login lookups, migrations, platform admin.

    Every use must be deliberate and small – grep for ``system_scope`` to audit them.
    """
    token = _system.set(True)
    try:
        yield
    finally:
        _system.reset(token)


class TenantContextMiddleware:
    """Pure ASGI middleware: every request and WebSocket starts with no tenant."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        t1, t2 = _current.set(None), _system.set(False)
        try:
            await self.app(scope, receive, send)
        finally:
            _current.reset(t1)
            _system.reset(t2)
