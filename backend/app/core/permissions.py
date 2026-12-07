"""Who may do what – the single place role permissions are decided.

Endpoints declare the permission they need with ``Depends(require(Perm.X))``; they never
check role names themselves. ``app/tests/unit/test_permissions.py`` has one test per row of
the matrix below and fails if a route under ``/api`` has no policy.

| Action                           | Owner | Manager | Waiter | Kitchen |
|----------------------------------|-------|---------|--------|---------|
| View all branches                |  ✓    |  own    |   –    |   –     |
| Edit menu & prices               |  ✓    |  ✓      |   –    |   –     |
| Toggle sold out                  |  ✓    |  ✓      |   –    |   ✓     |
| Change order status              |  ✓    |  ✓      | served |  prep   |
| Reassign tables / pause orders   |  ✓    |  ✓      |   –    |   –     |
| Reports                          |  ✓    |  ✓      |  own   |   –     |
| Staff management                 |  ✓    |  ✓*     |   –    |   –     |
| Billing / branding / delete      |  ✓    |  –      |   –    |   –     |

\\* A manager can add and manage waiters and kitchen staff only (``can_manage_role``).
"own" branches is enforced by the tenant context (``TenantContext.allowed_branch_ids``).
"""

from __future__ import annotations

from enum import StrEnum

from fastapi import HTTPException, status

from app.core.security import Role
from app.models.order import OrderStatus


class Perm(StrEnum):
    # Matrix rows
    VIEW_BRANCHES = "view_branches"
    EDIT_MENU = "edit_menu"
    TOGGLE_SOLD_OUT = "toggle_sold_out"
    ORDER_PREP = "order_prep"  # pending → preparing → ready
    ORDER_SERVE = "order_serve"  # ready → served
    ORDER_VOID = "order_void"
    REASSIGN_TABLES = "reassign_tables"
    PAUSE_ORDERING = "pause_ordering"
    REPORTS = "reports"
    REPORTS_OWN = "reports_own"
    STAFF_MANAGE = "staff_manage"
    BILLING = "billing"
    BRANDING = "branding"
    DELETE_RESTAURANT = "delete_restaurant"
    # Supporting permissions (not rows of the matrix, needed to do the job)
    ORDERS_VIEW = "orders_view"  # see orders and the menu (every staff screen)
    PLACE_ORDER = "place_order"  # staff entering an order for a table
    FLOOR = "floor"  # waiter floor: tables, bills, guest requests, clearing tables
    INVENTORY = "inventory"  # stock and recipes
    MANAGE_TABLES = "manage_tables"  # add tables, tablet links, pair devices
    MANAGE_BRANCHES = "manage_branches"  # add branches
    ONBOARDING = "onboarding"  # the set-up wizard and "Go live" (owners)


_EVERY_STAFF = {Perm.ORDERS_VIEW}
_MANAGER = {
    Perm.VIEW_BRANCHES,
    Perm.EDIT_MENU,
    Perm.TOGGLE_SOLD_OUT,
    Perm.ORDER_PREP,
    Perm.ORDER_SERVE,
    Perm.ORDER_VOID,
    Perm.REASSIGN_TABLES,
    Perm.PAUSE_ORDERING,
    Perm.REPORTS,
    Perm.REPORTS_OWN,
    Perm.STAFF_MANAGE,
    Perm.PLACE_ORDER,
    Perm.FLOOR,
    Perm.INVENTORY,
    Perm.MANAGE_TABLES,
} | _EVERY_STAFF

ROLE_PERMS: dict[str, frozenset[Perm]] = {
    Role.OWNER: frozenset(
        _MANAGER
        | {Perm.BILLING, Perm.BRANDING, Perm.DELETE_RESTAURANT, Perm.MANAGE_BRANCHES, Perm.ONBOARDING}
    ),
    Role.MANAGER: frozenset(_MANAGER),
    Role.WAITER: frozenset(_EVERY_STAFF | {Perm.ORDER_SERVE, Perm.REPORTS_OWN, Perm.PLACE_ORDER, Perm.FLOOR}),
    Role.KITCHEN: frozenset(_EVERY_STAFF | {Perm.TOGGLE_SOLD_OUT, Perm.ORDER_PREP}),
}


def has_perm(role: str | None, perm: Perm) -> bool:
    return perm in ROLE_PERMS.get(role or "", frozenset())


def forbid(detail: str = "Insufficient permissions") -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def check(role: str | None, perm: Perm) -> None:
    if not has_perm(role, perm):
        raise forbid()


# ---------------------------------------------------------------------------
# Order status: which permission each transition needs
# ---------------------------------------------------------------------------
def transition_perm(new_status: str) -> Perm:
    if new_status == OrderStatus.VOIDED:
        return Perm.ORDER_VOID
    if new_status == OrderStatus.SERVED:
        return Perm.ORDER_SERVE
    return Perm.ORDER_PREP  # preparing, ready


# ---------------------------------------------------------------------------
# Staff management: who may give / change which role
# ---------------------------------------------------------------------------
_MANAGEABLE: dict[str, frozenset[str]] = {
    Role.OWNER: frozenset({Role.OWNER, Role.MANAGER, Role.WAITER, Role.KITCHEN}),
    Role.MANAGER: frozenset({Role.WAITER, Role.KITCHEN}),
}


def can_manage_role(actor_role: str | None, target_role: str) -> bool:
    """May *actor_role* invite / edit / remove someone whose role is (or becomes) *target_role*?"""
    return target_role in _MANAGEABLE.get(actor_role or "", frozenset())


def check_manage_role(actor_role: str | None, *target_roles: str | None) -> None:
    for role in target_roles:
        if role is not None and not can_manage_role(actor_role, role):
            raise forbid("Managers can only add and manage waiters and kitchen staff")
