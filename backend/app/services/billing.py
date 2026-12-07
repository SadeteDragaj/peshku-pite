"""Billing provider hooks – the seam a payment provider plugs into later.

Today nothing is charged: ``BILLING_PROVIDER=none`` (the default) records nothing outside
Tablio. Every change to a restaurant's plan or status goes through ``apply_change`` – from
the super-admin console now, and from a provider webhook later – so there is one code path
that updates the row, writes the audit log and tells the provider.

To add a provider: implement ``BillingProvider``, register it in ``_PROVIDERS`` and add a
webhook route that verifies the provider's signature and calls ``apply_change``.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.tenant import AuditLog, Restaurant

log = logging.getLogger("tablio.billing")


@dataclass(frozen=True)
class Change:
    """What changed on a restaurant's subscription, and why."""

    action: str  # signup | plan_changed | trial_extended | suspended | reactivated
    plan: str | None = None
    status: str | None = None
    trial_ends_at: datetime | None = None
    reason: str = ""


class BillingProvider(Protocol):
    name: str

    async def on_change(self, restaurant: Restaurant, change: Change) -> None:
        """Mirror a change made in Tablio at the provider (create customer, swap price, …)."""


class NoBilling:
    name = "none"

    async def on_change(self, restaurant: Restaurant, change: Change) -> None:
        log.info("billing hook (no provider)", extra={"action": change.action, "plan": restaurant.plan})


_PROVIDERS: dict[str, BillingProvider] = {"none": NoBilling()}


def provider() -> BillingProvider:
    return _PROVIDERS.get(settings.BILLING_PROVIDER, _PROVIDERS["none"])


async def apply_change(
    db: AsyncSession, restaurant: Restaurant, change: Change, *, by_user_id: str | None, source: str = "platform"
) -> None:
    """Update the restaurant, audit it (in the restaurant's own log) and notify the provider.

    The caller must have the restaurant bound as the tenant (``tenant_scope``) and commits.
    """
    before = {"plan": restaurant.plan, "status": restaurant.status, "trial_ends_at": _iso(restaurant.trial_ends_at)}
    if change.plan is not None:
        restaurant.plan = change.plan
    if change.status is not None:
        restaurant.status = change.status
    if change.trial_ends_at is not None:
        restaurant.trial_ends_at = change.trial_ends_at
    after = {"plan": restaurant.plan, "status": restaurant.status, "trial_ends_at": _iso(restaurant.trial_ends_at)}
    db.add(
        AuditLog(
            user_id=by_user_id,
            action=f"billing_{change.action}",
            entity="restaurant",
            entity_id=restaurant.id,
            data={"before": before, "after": after, "reason": change.reason, "source": source},
        )
    )
    if not restaurant.is_demo:  # demo restaurants are never billed
        await provider().on_change(restaurant, change)


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None
