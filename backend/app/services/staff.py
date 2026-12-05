"""Staff of the current restaurant.

``User`` is global (one login across restaurants), so it is NOT tenant-filtered. Always reach
staff through ``Membership`` – which is – using these helpers; never ``select(User)`` or
``db.get(User, …)`` on an id that came from a request.
"""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tenant import Membership
from app.models.user import User


def staff_name(user: User) -> str:
    return user.full_name or user.email.split("@")[0]


async def members(
    db: AsyncSession, roles: tuple[str, ...] | None = None, active_only: bool = False
) -> list[tuple[User, Membership]]:
    query = select(User, Membership).join(Membership, Membership.user_id == User.id).order_by(Membership.created_at)
    if roles:
        query = query.where(Membership.role.in_(roles))
    if active_only:
        query = query.where(Membership.active.is_(True), User.active.is_(True))
    return [(u, m) for u, m in (await db.execute(query)).all()]


async def member(db: AsyncSession, user_id: str) -> tuple[User, Membership] | None:
    """The user *user_id* and their membership here, or None if they don't work here."""
    row = (
        await db.execute(
            select(User, Membership).join(Membership, Membership.user_id == User.id).where(User.id == user_id)
        )
    ).first()
    return (row[0], row[1]) if row else None


async def names(db: AsyncSession) -> dict[str, str]:
    """user id → display name, for everyone who works (or worked) here."""
    return {u.id: staff_name(u) for u, _ in await members(db)}
