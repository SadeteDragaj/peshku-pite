"""Tablio plans: the one place a plan's price and limits are written down.

``Restaurant.plan`` holds the key. MRR on the platform console is the sum of the monthly
price of every *paying* restaurant (status ``active``, not a demo); trials and suspended
restaurants count as 0. Prices are list prices in EUR, without VAT. Limits are informational
for now (shown in the console and on the subscription page), not enforced.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

from app.models.tenant import Restaurant, RestaurantStatus


@dataclass(frozen=True)
class Plan:
    key: str
    name: str
    monthly_eur: int
    branches: int | None  # None = unlimited
    tables: int | None

    def as_dict(self) -> dict:
        return asdict(self)


PLANS: dict[str, Plan] = {
    p.key: p
    for p in (
        Plan("starter", "Starter", 29, branches=1, tables=15),
        Plan("pro", "Pro", 59, branches=3, tables=60),
        Plan("business", "Business", 119, branches=None, tables=None),
    )
}
DEFAULT_PLAN = "starter"


def plan_of(key: str) -> Plan:
    """The plan for *key*; unknown keys (hand-edited rows) fall back to Starter's price."""
    return PLANS.get(key) or Plan(key, key.title(), PLANS[DEFAULT_PLAN].monthly_eur, None, None)


def mrr_of(restaurant: Restaurant) -> int:
    """What this restaurant adds to monthly recurring revenue, in whole euros."""
    if restaurant.is_demo or restaurant.status != RestaurantStatus.ACTIVE:
        return 0
    return plan_of(restaurant.plan).monthly_eur
